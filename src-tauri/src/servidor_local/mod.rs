//! PRP-030 · Fase 5: el servidor de meseros dentro de la caja.
//!
//! Solo en modo restaurante y con "Meseros en celular" prendido en Ajustes
//! (`business.meseros_celular`). Escucha en 0.0.0.0:8787 (la red del local, sin
//! internet), sirve la página del mesero y una API JSON pequeña. Escribe en la
//! MISMA SQLite que la pantalla de la caja (modo WAL + busy_timeout,
//! transacciones cortas con las guardias de pedidos-sql.ts) y avisa a la
//! pantalla con el evento `mesas-cambio`. Las comandas solo se ENCOLAN: las
//! imprime el trabajador de `impresion/` (aquí solo se le despierta).

pub mod api;
mod comanda;
mod datos;
mod pagina;
mod pedidos;
mod pin;
mod red;
mod reglas;
mod sesiones;
#[cfg(test)]
mod pruebas_api;
#[cfg(test)]
mod pruebas_bd;

use api::{Cambio, Estado};
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions};
use sqlx::{Connection, SqliteConnection, SqlitePool};
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use tauri::{Emitter, Manager};
use tokio::net::TcpListener;
use tokio::sync::{oneshot, Mutex};

/// Puerto fijo: el QR y la guía de instalación lo dan por hecho.
pub const PUERTO: u16 = 8787;
/// Evento que escucha la pantalla de Mesas para refrescarse al instante.
pub const EVENTO_MESAS: &str = "mesas-cambio";
/// Espera máxima cuando la caja está escribiendo al mismo tiempo.
const ESPERA_BASE: Duration = Duration::from_secs(5);

/// Un error para el celular: código HTTP y mensaje en palabras.
#[derive(Debug)]
pub struct Falla {
    pub estado: u16,
    pub mensaje: String,
}

impl Falla {
    pub fn pedido(m: impl Into<String>) -> Self {
        Falla { estado: 400, mensaje: m.into() }
    }
    pub fn no_existe(m: impl Into<String>) -> Self {
        Falla { estado: 404, mensaje: m.into() }
    }
    pub fn conflicto(m: impl Into<String>) -> Self {
        Falla { estado: 409, mensaje: m.into() }
    }
    /// Falla de la base u otra interna: el detalle va al registro, no al celular.
    pub fn interna(e: impl std::fmt::Display) -> Self {
        eprintln!("[meseros] {e}");
        Falla { estado: 500, mensaje: "La caja está ocupada o tuvo un problema. Intenta de nuevo.".into() }
    }
}

/// La misma base de la caja: WAL (lectores y un escritor a la vez) y espera de
/// hasta 5 s si la pantalla de la caja está escribiendo.
pub async fn abrir_pool(ruta: &Path) -> Result<SqlitePool, String> {
    let opciones = SqliteConnectOptions::new()
        .filename(ruta)
        .create_if_missing(false)
        .foreign_keys(true)
        .journal_mode(SqliteJournalMode::Wal)
        .busy_timeout(ESPERA_BASE);
    SqlitePoolOptions::new()
        .max_connections(4)
        .connect_with(opciones)
        .await
        .map_err(|e| format!("No se pudo abrir la base de la caja: {e}"))
}

/// Abre el puerto en toda la red del local; si está ocupado, lo dice en palabras.
pub async fn abrir_escucha(puerto: u16) -> Result<TcpListener, String> {
    TcpListener::bind(("0.0.0.0", puerto)).await.map_err(|e| match e.kind() {
        std::io::ErrorKind::AddrInUse => format!(
            "El puerto {puerto} ya lo está usando otro programa (¿otra copia de NegocIA POS abierta?). \
             Ciérralo o reinicia el computador y vuelve a prender «Meseros en celular»."
        ),
        std::io::ErrorKind::PermissionDenied => {
            format!("El sistema no dejó abrir el puerto {puerto}. Revisa el Firewall de Windows (Redes privadas).")
        }
        _ => format!("No se pudo abrir el puerto {puerto}: {e}"),
    })
}

/// El servidor corriendo y la forma de apagarlo.
pub struct Corriendo {
    apagar: oneshot::Sender<()>,
}

/// Atiende en `escucha` hasta que se apague.
pub fn servir(escucha: TcpListener, estado: Arc<Estado>) -> Corriendo {
    let (apagar, apagado) = oneshot::channel::<()>();
    let app = api::router(estado).into_make_service_with_connect_info::<SocketAddr>();
    tauri::async_runtime::spawn(async move {
        let r = axum::serve(escucha, app)
            .with_graceful_shutdown(async {
                let _ = apagado.await;
            })
            .await;
        if let Err(e) = r {
            eprintln!("[meseros] el servidor se detuvo: {e}");
        }
    });
    Corriendo { apagar }
}

/// Lo que se le avisa a la caja tras cada escritura del mesero.
fn avisador(app: tauri::AppHandle) -> Box<dyn Fn(Cambio) + Send + Sync> {
    Box::new(move |c| {
        if c == Cambio::Cocina {
            if let Some(d) = app.try_state::<crate::impresion::Despertador>() {
                d.0.notify_one();
            }
            let _ = app.emit(crate::impresion::EVENTO_COLA, ());
        }
        let _ = app.emit(EVENTO_MESAS, ());
    })
}

/// Control del servidor (uno solo por caja).
pub struct ControlMeseros {
    ruta: PathBuf,
    corriendo: Mutex<Option<Corriendo>>,
    error: std::sync::Mutex<Option<String>>,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EstadoMeseros {
    activo: bool,
    error: Option<String>,
    /// false = esta versión de la caja no trae la página del mesero.
    pagina: bool,
}

/// (es restaurante, meseros en celular prendido). Sin fila o sin columna: no.
async fn leer_ajuste(ruta: &Path) -> (bool, bool) {
    let opciones = SqliteConnectOptions::new().filename(ruta).create_if_missing(false).busy_timeout(ESPERA_BASE);
    let Ok(mut c) = SqliteConnection::connect_with(&opciones).await else { return (false, false) };
    let fila: Option<(String, i64)> = sqlx::query_as("SELECT tipo_negocio, meseros_celular FROM business LIMIT 1")
        .fetch_optional(&mut c)
        .await
        .ok()
        .flatten();
    let _ = c.close().await;
    fila.map(|(t, m)| (t == "restaurant", m == 1)).unwrap_or((false, false))
}

impl ControlMeseros {
    async fn encender(&self, app: &tauri::AppHandle) -> Result<Corriendo, String> {
        let escucha = abrir_escucha(PUERTO).await?;
        let pool = abrir_pool(&self.ruta).await?;
        let estado = Estado { pool, sesiones: Default::default(), al_cambiar: avisador(app.clone()) };
        Ok(servir(escucha, Arc::new(estado)))
    }

    fn estado(&self, activo: bool) -> EstadoMeseros {
        let error = self.error.lock().unwrap_or_else(|e| e.into_inner()).clone();
        EstadoMeseros { activo, error, pagina: pagina::hay_pagina() }
    }
}

/// Prende o apaga el servidor según lo guardado en la base (tipo de negocio +
/// interruptor). La caja lo llama al abrir, al cambiar el interruptor y al
/// cambiar el tipo de negocio.
#[tauri::command]
pub async fn meseros_sincronizar(
    app: tauri::AppHandle,
    control: tauri::State<'_, ControlMeseros>,
) -> Result<EstadoMeseros, String> {
    let (restaurante, prendido) = leer_ajuste(&control.ruta).await;
    let mut corriendo = control.corriendo.lock().await;
    let mut error = None;
    if restaurante && prendido {
        if corriendo.is_none() {
            match control.encender(&app).await {
                Ok(c) => *corriendo = Some(c),
                Err(e) => error = Some(e),
            }
        }
    } else if let Some(c) = corriendo.take() {
        let _ = c.apagar.send(());
    }
    *control.error.lock().unwrap_or_else(|e| e.into_inner()) = error;
    Ok(control.estado(corriendo.is_some()))
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Conexion {
    #[serde(flatten)]
    estado: EstadoMeseros,
    /// La dirección del QR (None si la caja no está en ninguna red).
    url: Option<String>,
    /// Todas las IPs de la caja en la red local (la del QR primero).
    ips: Vec<String>,
    qr: Option<red::Qr>,
}

/// Lo que muestra "Meseros: conectar celular": la IP de este momento y su QR.
#[tauri::command]
pub async fn meseros_conexion(control: tauri::State<'_, ControlMeseros>) -> Result<Conexion, String> {
    let activo = control.corriendo.lock().await.is_some();
    let ips = red::ips_locales();
    let url = ips.first().map(|ip| red::url(*ip, PUERTO));
    let qr = match &url {
        Some(u) => Some(red::qr(u)?),
        None => None,
    };
    Ok(Conexion { estado: control.estado(activo), url, ips: ips.iter().map(|i| i.to_string()).collect(), qr })
}

/// Registra el control (apagado). La caja lo prende con `meseros_sincronizar`
/// cuando la base ya tiene sus migraciones.
pub fn iniciar(app: &tauri::AppHandle, ruta: PathBuf) {
    app.manage(ControlMeseros { ruta, corriendo: Mutex::new(None), error: Default::default() });
}
