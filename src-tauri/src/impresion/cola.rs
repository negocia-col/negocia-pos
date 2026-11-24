//! PRP-030 · Fase 4: el trabajador que imprime la cola `comandas`.
//!
//! UN solo trabajador (una tarea tokio que arranca con la app) toma las
//! comandas pendientes en orden de llegada, una a la vez: nunca dos tareas
//! imprimen lo mismo. Éxito → `impresa = 1`; fallo → `intentos + 1` y
//! `ultimo_error`, y se reintenta en la siguiente vuelta con un respiro que
//! crece (2, 4, 8, 16, 30 s). Sin impresora activa no hace nada: las comandas
//! esperan en la cola. Las condiciones van dentro del UPDATE (`AND impresa = 0`).

use super::{escpos, validar_destino};
use sqlx::{sqlite::SqliteConnectOptions, Connection, Row, SqliteConnection};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::Notify;

/// Lo que lleva más de 12 h en la cola ya no sale solo (un almuerzo de ayer no
/// se cocina hoy). La caja usa la misma ventana: `VENTANA_COLA_MS` en comandas-repo.ts.
pub const VENTANA_COLA_MS: i64 = 12 * 60 * 60 * 1000;
const INTERVALO: Duration = Duration::from_secs(2);
const RESPIRO_MAX: Duration = Duration::from_secs(30);

/// Resultado de una vuelta por la cola.
#[derive(Debug, PartialEq)]
pub enum Vuelta {
    /// No había nada que imprimir (o no hay impresora activa).
    Quieta,
    /// Imprimió estas comandas.
    Imprimio(usize),
    /// La impresora falló: quedó anotado en la comanda (intentos + 1).
    Fallo(String),
}

pub fn ahora_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

async fn abrir(ruta: &Path) -> Result<SqliteConnection, String> {
    let opciones = SqliteConnectOptions::new()
        .filename(ruta)
        .create_if_missing(false)
        .foreign_keys(true)
        .busy_timeout(Duration::from_secs(5));
    SqliteConnection::connect_with(&opciones)
        .await
        .map_err(|e| e.to_string())
}

struct Impresora {
    ip: String,
    puerto: i64,
    ancho_mm: i64,
}

async fn impresora_activa(c: &mut SqliteConnection) -> Result<Option<Impresora>, String> {
    let fila = sqlx::query("SELECT ip, puerto, ancho_mm FROM impresoras WHERE activa = 1 LIMIT 1")
        .fetch_optional(&mut *c)
        .await
        .map_err(|e| e.to_string())?;
    Ok(fila.map(|f| Impresora {
        ip: f.get("ip"),
        puerto: f.get("puerto"),
        ancho_mm: f.get("ancho_mm"),
    }))
}

struct Pendiente {
    id: String,
    texto: String,
    es_copia: bool,
}

async fn siguiente(c: &mut SqliteConnection, limite: i64) -> Result<Option<Pendiente>, String> {
    let fila = sqlx::query(
        "SELECT id, texto, copia_de IS NOT NULL AS es_copia FROM comandas
         WHERE impresa = 0 AND created_at >= ? ORDER BY created_at, id LIMIT 1",
    )
    .bind(limite)
    .fetch_optional(&mut *c)
    .await
    .map_err(|e| e.to_string())?;
    Ok(fila.map(|f| Pendiente {
        id: f.get("id"),
        texto: f.get("texto"),
        es_copia: f.get::<i64, _>("es_copia") == 1,
    }))
}

async fn marcar(c: &mut SqliteConnection, id: &str, error: Option<&str>) -> Result<(), String> {
    let q = match error {
        None => sqlx::query("UPDATE comandas SET impresa = 1, impresa_at = ? WHERE id = ? AND impresa = 0")
            .bind(ahora_ms())
            .bind(id),
        Some(e) => sqlx::query(
            "UPDATE comandas SET intentos = intentos + 1, ultimo_error = ? WHERE id = ? AND impresa = 0",
        )
        .bind(e)
        .bind(id),
    };
    q.execute(&mut *c).await.map_err(|e| e.to_string())?;
    Ok(())
}

/// Una vuelta: imprime en orden todo lo pendiente; al primer fallo se detiene
/// (si la impresora no responde, tampoco va a responder a la siguiente).
/// `Err` = no se pudo leer la base (aún sin migrar, ocupada…): no cambia nada.
pub async fn ciclo(ruta: &Path) -> Result<Vuelta, String> {
    let mut c = abrir(ruta).await?;
    let Some(imp) = impresora_activa(&mut c).await? else {
        return Ok(Vuelta::Quieta);
    };
    let destino = validar_destino(&imp.ip, imp.puerto);
    let mut impresas = 0;
    while let Some(p) = siguiente(&mut c, ahora_ms() - VENTANA_COLA_MS).await? {
        let envio = match &destino {
            Ok(d) => escpos::enviar(*d, &escpos::ticket(&p.texto, imp.ancho_mm, p.es_copia)).await,
            Err(e) => Err(e.clone()),
        };
        match envio {
            Ok(()) => {
                marcar(&mut c, &p.id, None).await?;
                impresas += 1;
            }
            Err(e) => {
                marcar(&mut c, &p.id, Some(&e)).await?;
                return Ok(Vuelta::Fallo(e));
            }
        }
    }
    Ok(if impresas > 0 { Vuelta::Imprimio(impresas) } else { Vuelta::Quieta })
}

/// El trabajador: una vuelta cada ~2 s, o al instante si lo despiertan
/// (`despertar_impresion` tras encolar). `cambio` se llama cuando la cola
/// cambió (imprimió o falló) para que la pantalla se refresque.
pub async fn trabajar(ruta: PathBuf, aviso: Arc<Notify>, cambio: impl Fn()) {
    let mut espera = INTERVALO;
    loop {
        tokio::select! {
            _ = tokio::time::sleep(espera) => {}
            _ = aviso.notified() => {}
        }
        espera = match ciclo(&ruta).await {
            Ok(Vuelta::Quieta) => INTERVALO,
            Ok(Vuelta::Imprimio(_)) => {
                cambio();
                INTERVALO
            }
            Ok(Vuelta::Fallo(_)) => {
                cambio();
                (espera * 2).min(RESPIRO_MAX)
            }
            Err(_) => (espera * 2).min(RESPIRO_MAX),
        };
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;
    use tokio::io::AsyncReadExt;
    use tokio::net::TcpListener;

    type Recibido = Arc<Mutex<Vec<Vec<u8>>>>;

    /// Base temporal con TODAS las migraciones reales, una mesa y una cuenta.
    async fn base(nombre: &str) -> PathBuf {
        let ruta = std::env::temp_dir().join(format!("negocia_cola_{nombre}_{}.db", std::process::id()));
        for ext in ["", "-wal", "-shm"] {
            let _ = std::fs::remove_file(format!("{}{}", ruta.display(), ext));
        }
        let opts = SqliteConnectOptions::new().filename(&ruta).create_if_missing(true);
        let mut c = SqliteConnection::connect_with(&opts).await.unwrap();
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("migrations");
        let mut archivos: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok().map(|e| e.path()))
            .filter(|p| p.extension().map(|x| x == "sql").unwrap_or(false))
            .collect();
        archivos.sort();
        for f in archivos {
            sqlx::raw_sql(&std::fs::read_to_string(f).unwrap()).execute(&mut c).await.unwrap();
        }
        sqlx::raw_sql(
            "INSERT INTO mesas (id, nombre) VALUES ('m4', 'Mesa 4');
             INSERT INTO pedidos (id, mesa_id, estado, abierto_at) VALUES ('ped1', 'm4', 'abierto', 1);",
        )
        .execute(&mut c)
        .await
        .unwrap();
        ruta
    }

    async fn sql(ruta: &Path, q: &str) {
        let mut c = abrir(ruta).await.unwrap();
        sqlx::raw_sql(q).execute(&mut c).await.unwrap();
    }

    async fn encolar(ruta: &Path, id: &str, texto: &str, created_at: i64) {
        let mut c = abrir(ruta).await.unwrap();
        sqlx::query("INSERT INTO comandas (id, pedido_id, tipo, texto, created_at) VALUES (?, 'ped1', 'nueva', ?, ?)")
            .bind(id)
            .bind(texto)
            .bind(created_at)
            .execute(&mut c)
            .await
            .unwrap();
    }

    async fn impresora(ruta: &Path, puerto: u16) {
        sql(ruta, &format!("INSERT INTO impresoras (id, ip, puerto, ancho_mm) VALUES ('cocina', '127.0.0.1', {puerto}, 80)")).await;
    }

    /// (impresa, intentos, ultimo_error) de una comanda.
    async fn estado(ruta: &Path, id: &str) -> (i64, i64, Option<String>) {
        let mut c = abrir(ruta).await.unwrap();
        sqlx::query_as("SELECT impresa, intentos, ultimo_error FROM comandas WHERE id = ?")
            .bind(id)
            .fetch_one(&mut c)
            .await
            .unwrap()
    }

    /// Impresora falsa: guarda lo que recibe cada conexión.
    fn impresora_falsa(l: TcpListener) -> Recibido {
        let recibido: Recibido = Arc::new(Mutex::new(Vec::new()));
        let r = recibido.clone();
        tokio::spawn(async move {
            loop {
                let (mut s, _) = l.accept().await.unwrap();
                let mut buf = Vec::new();
                s.read_to_end(&mut buf).await.unwrap();
                r.lock().unwrap().push(buf);
            }
        });
        recibido
    }

    async fn esperar_papeles(r: &Recibido, n: usize) {
        for _ in 0..100 {
            if r.lock().unwrap().len() >= n {
                return;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    }

    fn contiene(b: &[u8], x: &[u8]) -> bool {
        b.windows(x.len()).any(|w| w == x)
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn imprime_en_orden_y_marca_impresa() {
        let ruta = base("orden").await;
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let puerto = l.local_addr().unwrap().port();
        let recibido = impresora_falsa(l);
        let ahora = ahora_ms();
        // "b" llegó antes que "a": sale primero aunque su id sea mayor.
        encolar(&ruta, "b", "## MESA 4\n## 1 x Ñandú", ahora - 2000).await;
        encolar(&ruta, "a", "## ADICIÓN MESA 4", ahora - 1000).await;
        // Una de hace más de 12 h ya no sale sola.
        encolar(&ruta, "vieja", "## MESA 9", ahora - VENTANA_COLA_MS - 1000).await;
        // Sin impresora: no hace nada y no cuenta intentos.
        assert_eq!(ciclo(&ruta).await.unwrap(), Vuelta::Quieta);
        assert_eq!(estado(&ruta, "b").await, (0, 0, None));

        impresora(&ruta, puerto).await;
        assert_eq!(ciclo(&ruta).await.unwrap(), Vuelta::Imprimio(2));
        esperar_papeles(&recibido, 2).await;
        let papeles = recibido.lock().unwrap().clone();
        assert_eq!(papeles.len(), 2);
        assert!(papeles[0].starts_with(&[0x1B, b'@']));
        assert!(contiene(&papeles[0], &escpos::a_cp850("1 x Ñandú")));
        assert!(contiene(&papeles[1], &escpos::a_cp850("ADICIÓN MESA 4")));
        assert_eq!(estado(&ruta, "a").await.0, 1);
        assert_eq!(estado(&ruta, "b").await.0, 1);
        assert_eq!(estado(&ruta, "vieja").await.0, 0);
        // Otra vuelta no reimprime nada.
        assert_eq!(ciclo(&ruta).await.unwrap(), Vuelta::Quieta);
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert_eq!(recibido.lock().unwrap().len(), 2);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn impresora_apagada_queda_en_cola_y_luego_sale_una_vez() {
        let ruta = base("apagada").await;
        // Un puerto libre donde nadie escucha = impresora apagada.
        let puerto = TcpListener::bind("127.0.0.1:0").await.unwrap().local_addr().unwrap().port();
        impresora(&ruta, puerto).await;
        encolar(&ruta, "c1", "## MESA 4\n!! NOTA: sin cebolla", ahora_ms()).await;

        let Vuelta::Fallo(error) = ciclo(&ruta).await.unwrap() else { panic!("debió fallar") };
        assert!(error.starts_with(&format!("No responde la impresora en 127.0.0.1:{puerto}")), "{error}");
        assert_eq!(estado(&ruta, "c1").await, (0, 1, Some(error)));
        assert!(matches!(ciclo(&ruta).await.unwrap(), Vuelta::Fallo(_)));
        assert_eq!(estado(&ruta, "c1").await.1, 2, "cada vuelta fallida suma un intento");

        // Se prende la impresora: sale UNA vez.
        let recibido = impresora_falsa(TcpListener::bind(("127.0.0.1", puerto)).await.unwrap());
        assert_eq!(ciclo(&ruta).await.unwrap(), Vuelta::Imprimio(1));
        assert_eq!(ciclo(&ruta).await.unwrap(), Vuelta::Quieta);
        esperar_papeles(&recibido, 1).await;
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert_eq!(recibido.lock().unwrap().len(), 1, "sin duplicarse");
        assert_eq!(estado(&ruta, "c1").await.0, 1);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn despertar_imprime_sin_esperar_la_vuelta() {
        let ruta = base("despertar").await;
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let puerto = l.local_addr().unwrap().port();
        let recibido = impresora_falsa(l);
        impresora(&ruta, puerto).await;
        let aviso = Arc::new(Notify::new());
        let cambios = Arc::new(Mutex::new(0));
        let (r, a, k) = (ruta.clone(), aviso.clone(), cambios.clone());
        let tarea = tokio::spawn(async move { trabajar(r, a, move || *k.lock().unwrap() += 1).await });
        encolar(&ruta, "d1", "## MESA 4", ahora_ms()).await;
        aviso.notify_one();
        // La vuelta normal es de 2 s: si sale antes de 1 s, fue el aviso.
        tokio::time::sleep(Duration::from_millis(1000)).await;
        assert_eq!(estado(&ruta, "d1").await.0, 1);
        assert_eq!(recibido.lock().unwrap().len(), 1);
        assert_eq!(*cambios.lock().unwrap(), 1, "avisa a la pantalla que la cola cambió");
        tarea.abort();
    }
}
