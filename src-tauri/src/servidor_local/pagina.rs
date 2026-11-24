//! PRP-030 · Fase 5: la página del mesero, embebida en el binario de la caja
//! (sin archivos sueltos que se pierdan). Sale de `mesero/dist` (el build de
//! `npm run build:mesero`, que corre dentro de `npm run build` antes de empaquetar).

use axum::extract::Path;
use axum::http::{header, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};

#[derive(rust_embed::Embed)]
#[folder = "../mesero/dist"]
#[allow_missing = true]
struct Archivos;

/// Política de contenido de la página: solo lo suyo (nada de internet).
const CSP: &str = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; \
                   connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

fn tipo(ruta: &str) -> &'static str {
    match ruta.rsplit('.').next().unwrap_or("") {
        "html" => "text/html; charset=utf-8",
        "js" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "ico" => "image/x-icon",
        "json" | "webmanifest" => "application/json",
        _ => "application/octet-stream",
    }
}

fn servir(ruta: &str, cache: &'static str) -> Response {
    let Some(a) = Archivos::get(ruta) else {
        return if ruta == "index.html" {
            (StatusCode::SERVICE_UNAVAILABLE, "La página del mesero no viene en esta versión de la caja.").into_response()
        } else {
            (StatusCode::NOT_FOUND, "No existe.").into_response()
        };
    };
    let mut r = a.data.into_owned().into_response();
    let h = r.headers_mut();
    h.insert(header::CONTENT_TYPE, HeaderValue::from_static(tipo(ruta)));
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static(cache));
    if ruta.ends_with(".html") {
        h.insert(header::CONTENT_SECURITY_POLICY, HeaderValue::from_static(CSP));
    }
    r
}

/// `/`: la página (sin caché: al actualizar la caja, el celular toma la nueva).
pub async fn inicio() -> Response {
    servir("index.html", "no-cache")
}

/// `/assets/…`: llevan huella en el nombre → se pueden guardar mucho tiempo.
pub async fn archivo(Path(ruta): Path<String>) -> Response {
    if ruta.contains("..") || ruta.contains('\\') {
        return (StatusCode::NOT_FOUND, "No existe.").into_response();
    }
    servir(&format!("assets/{ruta}"), "public, max-age=31536000, immutable")
}

/// ¿La página viene embebida? (para las pruebas y el aviso en la caja).
pub fn hay_pagina() -> bool {
    Archivos::get("index.html").is_some()
}
