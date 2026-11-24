//! PRP-030 · Fase 5: las rutas del servidor de meseros (axum).
//!
//! Sin sesión, todo lo de /api responde 401 (menos /api/entrar). Lo que entra
//! se valida con tipos estrictos (campos de más = 400) y cuerpos de máximo 8 KB.
//! Las rutas de cobrar, anular enviados, ventas o reportes NO EXISTEN (404).

use super::datos;
use super::pedidos::{self, NuevoPlato};
use super::pin;
use super::sesiones::{Sesion, Sesiones};
use super::Falla;
use axum::extract::rejection::JsonRejection;
use axum::extract::{ConnectInfo, DefaultBodyLimit, Path, Request, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post};
use axum::{Extension, Json, Router};
use sqlx::SqlitePool;
use std::net::SocketAddr;
use std::sync::Arc;

const COOKIE: &str = "mesero";
const MAX_CUERPO: usize = 8 * 1024;
const MAX_ID: usize = 64;
const MAX_NOTA_CRUDA: usize = 500;
const MAX_OPCIONES: usize = 40;

/// Qué cambió (para avisar a la pantalla de la caja y al trabajador de impresión).
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Cambio {
    Mesas,
    Cocina,
}

pub struct Estado {
    pub pool: SqlitePool,
    pub sesiones: Sesiones,
    pub al_cambiar: Box<dyn Fn(Cambio) + Send + Sync>,
}

type Compartido = Arc<Estado>;
type Resultado<T> = Result<Json<T>, Falla>;

impl IntoResponse for Falla {
    fn into_response(self) -> Response {
        let estado = StatusCode::from_u16(self.estado).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
        (estado, Json(serde_json::json!({ "error": self.mensaje }))).into_response()
    }
}

fn cuerpo<T>(c: Result<Json<T>, JsonRejection>) -> Result<T, Falla> {
    c.map(|Json(v)| v).map_err(|r| {
        if r.status() == StatusCode::PAYLOAD_TOO_LARGE {
            Falla { estado: 413, mensaje: "Lo que mandó el celular es demasiado grande.".into() }
        } else {
            Falla::pedido("Los datos que mandó el celular no son válidos. Recarga la página.")
        }
    })
}

fn id_valido(id: &str) -> Result<(), Falla> {
    let ok = !id.is_empty() && id.len() <= MAX_ID && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
    if ok {
        Ok(())
    } else {
        Err(Falla::no_existe("No existe."))
    }
}

pub fn router(estado: Compartido) -> Router {
    let con_sesion = Router::new()
        .route("/api/sesion", get(sesion))
        .route("/api/salir", post(salir))
        .route("/api/mesas", get(mesas))
        .route("/api/carta", get(carta))
        .route("/api/mesas/{id}/cuenta", get(cuenta))
        .route("/api/mesas/{id}/platos", post(agregar))
        .route("/api/mesas/{id}/enviar", post(enviar))
        .route("/api/platos/{id}/cantidad", post(cantidad))
        .route("/api/platos/{id}/nota", post(nota))
        .route("/api/platos/{id}", delete(quitar))
        .route_layer(middleware::from_fn_with_state(estado.clone(), exigir_sesion));
    Router::new()
        .merge(con_sesion)
        .route("/api/entrar", post(entrar))
        .route("/", get(super::pagina::inicio))
        .route("/assets/{*ruta}", get(super::pagina::archivo))
        .fallback(|| async { Falla::no_existe("No existe.") })
        .layer(DefaultBodyLimit::max(MAX_CUERPO))
        .layer(middleware::from_fn(cabeceras))
        .with_state(estado)
}

/// Solo se atiende por IP o `localhost` (frena el "DNS rebinding": una página
/// de internet que se haga pasar por la caja). Y cabeceras de seguridad.
async fn cabeceras(req: Request, next: Next) -> Response {
    let host = req.headers().get(header::HOST).and_then(|h| h.to_str().ok()).unwrap_or("");
    if !host_permitido(host) {
        return Falla { estado: 421, mensaje: "Entra con la dirección que muestra la caja.".into() }.into_response();
    }
    let es_api = req.uri().path().starts_with("/api/");
    let mut r = next.run(req).await;
    let h = r.headers_mut();
    h.insert("x-content-type-options", HeaderValue::from_static("nosniff"));
    h.insert("x-frame-options", HeaderValue::from_static("DENY"));
    h.insert("referrer-policy", HeaderValue::from_static("no-referrer"));
    if es_api {
        h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    }
    r
}

pub fn host_permitido(host: &str) -> bool {
    let sin_puerto = match host.rsplit_once(':') {
        Some((h, p)) if p.bytes().all(|b| b.is_ascii_digit()) && !h.ends_with(':') => h,
        _ => host,
    };
    let sin_corchetes = sin_puerto.trim_start_matches('[').trim_end_matches(']');
    sin_puerto.eq_ignore_ascii_case("localhost") || sin_corchetes.parse::<std::net::IpAddr>().is_ok()
}

fn token_de(headers: &HeaderMap) -> Option<String> {
    let cookies = headers.get(header::COOKIE)?.to_str().ok()?;
    cookies
        .split(';')
        .filter_map(|c| c.trim().split_once('='))
        .find(|(k, _)| *k == COOKIE)
        .map(|(_, v)| v.to_string())
}

/// Sin sesión válida (o con el usuario desactivado) → 401.
async fn exigir_sesion(State(e): State<Compartido>, mut req: Request, next: Next) -> Response {
    let sesion = token_de(req.headers()).and_then(|t| e.sesiones.buscar(&t));
    let Some(s) = sesion else {
        return Falla { estado: 401, mensaje: "Entra con tu PIN.".into() }.into_response();
    };
    match datos::nombre_si_activo(&e.pool, &s.usuario_id).await {
        Ok(Some(_)) => {}
        Ok(None) => return Falla { estado: 401, mensaje: "Tu usuario ya no está activo en la caja.".into() }.into_response(),
        Err(f) => return f.into_response(),
    }
    req.extensions_mut().insert(s);
    next.run(req).await
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct Entrar {
    pin: String,
}

#[derive(serde::Serialize)]
struct Quien {
    nombre: String,
}

async fn entrar(
    State(e): State<Compartido>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    c: Result<Json<Entrar>, JsonRejection>,
) -> Result<Response, Falla> {
    let Entrar { pin: el_pin } = cuerpo(c)?;
    let quedan = e.sesiones.intentar(addr.ip()).map_err(bloqueado)?;
    let usuarios = if pin::forma_valida(&el_pin) { datos::usuarios_activos(&e.pool).await? } else { Vec::new() };
    let encontrado = tokio::task::spawn_blocking(move || usuarios.into_iter().find(|(_, _, h)| pin::verificar(&el_pin, h)))
        .await
        .map_err(Falla::interna)?;
    let Some((id, nombre, _)) = encontrado else {
        return Err(if quedan == 0 { bloqueado(super::sesiones::BLOQUEO.as_secs()) } else { Falla { estado: 401, mensaje: "PIN incorrecto.".into() } });
    };
    e.sesiones.acierto(addr.ip());
    let token = e.sesiones.crear(&id, &nombre);
    let cookie = format!(
        "{COOKIE}={token}; HttpOnly; SameSite=Strict; Path=/; Max-Age={}",
        super::sesiones::DURACION_SESION.as_secs()
    );
    let mut r = Json(Quien { nombre }).into_response();
    r.headers_mut().insert(header::SET_COOKIE, HeaderValue::from_str(&cookie).map_err(Falla::interna)?);
    Ok(r)
}

fn bloqueado(seg: u64) -> Falla {
    let min = seg.div_ceil(60);
    Falla { estado: 429, mensaje: format!("Demasiados PIN errados. Espera {min} min y vuelve a intentar.") }
}

async fn sesion(Extension(s): Extension<Sesion>) -> Json<Quien> {
    Json(Quien { nombre: s.nombre })
}

async fn salir(State(e): State<Compartido>, headers: HeaderMap) -> Response {
    if let Some(t) = token_de(&headers) {
        e.sesiones.cerrar(&t);
    }
    let mut r = StatusCode::NO_CONTENT.into_response();
    r.headers_mut().insert(header::SET_COOKIE, HeaderValue::from_static("mesero=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0"));
    r
}

async fn mesas(State(e): State<Compartido>) -> Resultado<Vec<datos::MesaPlano>> {
    datos::plano(&e.pool).await.map(Json)
}

async fn carta(State(e): State<Compartido>) -> Resultado<Vec<datos::PlatoCarta>> {
    datos::carta(&e.pool).await.map(Json)
}

async fn cuenta(State(e): State<Compartido>, Path(id): Path<String>) -> Resultado<datos::CuentaVista> {
    id_valido(&id)?;
    let c = datos::cuenta(&e.pool, &id).await?;
    c.map(Json).ok_or_else(|| Falla::no_existe("Esa mesa ya no existe. Vuelve al plano de mesas."))
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Agregar {
    #[serde(default)]
    id: Option<String>,
    product_id: String,
    cantidad: i64,
    #[serde(default)]
    opciones: Vec<String>,
    #[serde(default)]
    nota: Option<String>,
}

/// Agrega un plato y devuelve la cuenta como quedó.
async fn agregar(
    State(e): State<Compartido>,
    Extension(s): Extension<Sesion>,
    Path(mesa): Path<String>,
    c: Result<Json<Agregar>, JsonRejection>,
) -> Resultado<datos::CuentaVista> {
    let a = cuerpo(c)?;
    id_valido(&mesa)?;
    id_valido(&a.product_id)?;
    if let Some(id) = &a.id {
        id_valido(id)?;
    }
    if a.opciones.len() > MAX_OPCIONES || a.opciones.iter().any(|o| id_valido(o).is_err()) {
        return Err(Falla::pedido("Las opciones escogidas no son válidas."));
    }
    if a.nota.as_ref().is_some_and(|n| n.chars().count() > MAX_NOTA_CRUDA) {
        return Err(Falla::pedido("La nota es demasiado larga."));
    }
    let nuevo = NuevoPlato { id: a.id, mesa_id: mesa.clone(), product_id: a.product_id, cantidad: a.cantidad, opciones: a.opciones, nota: a.nota };
    pedidos::agregar(&e.pool, &s.usuario_id, &nuevo).await?;
    (e.al_cambiar)(Cambio::Mesas);
    cuenta(State(e), Path(mesa)).await
}

#[derive(serde::Serialize)]
struct Enviado {
    enviados: usize,
}

async fn enviar(State(e): State<Compartido>, Path(mesa): Path<String>) -> Resultado<Enviado> {
    id_valido(&mesa)?;
    let enviados = pedidos::enviar(&e.pool, &mesa).await?;
    if enviados > 0 {
        (e.al_cambiar)(Cambio::Cocina);
    }
    Ok(Json(Enviado { enviados }))
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct Cantidad {
    cantidad: i64,
}

async fn cantidad(State(e): State<Compartido>, Path(id): Path<String>, c: Result<Json<Cantidad>, JsonRejection>) -> Result<StatusCode, Falla> {
    let Cantidad { cantidad } = cuerpo(c)?;
    id_valido(&id)?;
    pedidos::cambiar_cantidad(&e.pool, &id, cantidad).await?;
    (e.al_cambiar)(Cambio::Mesas);
    Ok(StatusCode::NO_CONTENT)
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct Nota {
    nota: Option<String>,
}

async fn nota(State(e): State<Compartido>, Path(id): Path<String>, c: Result<Json<Nota>, JsonRejection>) -> Result<StatusCode, Falla> {
    let Nota { nota } = cuerpo(c)?;
    id_valido(&id)?;
    if nota.as_ref().is_some_and(|n| n.chars().count() > MAX_NOTA_CRUDA) {
        return Err(Falla::pedido("La nota es demasiado larga."));
    }
    pedidos::cambiar_nota(&e.pool, &id, nota.as_deref()).await?;
    (e.al_cambiar)(Cambio::Mesas);
    Ok(StatusCode::NO_CONTENT)
}

async fn quitar(State(e): State<Compartido>, Path(id): Path<String>) -> Result<StatusCode, Falla> {
    id_valido(&id)?;
    pedidos::quitar(&e.pool, &id).await?;
    (e.al_cambiar)(Cambio::Mesas);
    Ok(StatusCode::NO_CONTENT)
}
