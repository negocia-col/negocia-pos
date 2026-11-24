//! PRP-030 · Fase 5: pruebas de la API del mesero (rutas reales de axum sobre
//! una SQLite temporal con todas las migraciones): sesión, PIN, bloqueo,
//! validación de lo que llega, precio recalculado y rutas que NO existen.

use super::api::{router, Cambio, Estado};
use super::pruebas_bd::{base, estado, uno, Avisos};
use axum::body::Body;
use axum::extract::connect_info::MockConnectInfo;
use axum::http::{header, Request, StatusCode};
use serde_json::{json, Value};
use std::net::SocketAddr;
use std::sync::Arc;
use tower::ServiceExt;

const HOST: &str = "192.168.1.10:8787";

struct Prueba {
    estado: Arc<Estado>,
    avisos: Avisos,
}

struct Respuesta {
    codigo: StatusCode,
    json: Value,
    cookie: Option<String>,
}

impl Prueba {
    async fn nueva(nombre: &str) -> Prueba {
        let (estado, avisos) = estado(&base(nombre).await).await;
        Prueba { estado, avisos }
    }

    /// Una petición desde el celular con IP `ip` (último número de 192.168.1.x).
    async fn pedir(&self, ip: u8, metodo: &str, uri: &str, cuerpo: Option<Value>, cookie: Option<&str>) -> Respuesta {
        let app = router(self.estado.clone()).layer(MockConnectInfo(SocketAddr::from(([192, 168, 1, ip], 40000))));
        let mut req = Request::builder().method(metodo).uri(uri).header(header::HOST, HOST);
        if let Some(c) = cookie {
            req = req.header(header::COOKIE, c);
        }
        let body = match cuerpo {
            Some(v) => {
                req = req.header(header::CONTENT_TYPE, "application/json");
                Body::from(v.to_string())
            }
            None => Body::empty(),
        };
        let r = app.oneshot(req.body(body).unwrap()).await.unwrap();
        let codigo = r.status();
        let cookie = r.headers().get(header::SET_COOKIE).map(|v| v.to_str().unwrap().to_string());
        let bytes = axum::body::to_bytes(r.into_body(), 1 << 20).await.unwrap();
        let json = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
        Respuesta { codigo, json, cookie }
    }

    /// Entra con el PIN de Juan (2580, hash de pin.ts) y devuelve la cookie.
    async fn entrar(&self) -> String {
        let r = self.pedir(50, "POST", "/api/entrar", Some(json!({ "pin": "2580" })), None).await;
        assert_eq!(r.codigo, StatusCode::OK, "{:?}", r.json);
        r.cookie.unwrap().split(';').next().unwrap().to_string()
    }
}

const PROTEGIDAS: &[(&str, &str)] = &[
    ("GET", "/api/sesion"),
    ("POST", "/api/salir"),
    ("GET", "/api/mesas"),
    ("GET", "/api/carta"),
    ("GET", "/api/mesas/m1/cuenta"),
    ("POST", "/api/mesas/m1/platos"),
    ("POST", "/api/mesas/m1/enviar"),
    ("POST", "/api/platos/x/cantidad"),
    ("POST", "/api/platos/x/nota"),
    ("DELETE", "/api/platos/x"),
];

#[tokio::test]
async fn sin_sesion_todo_responde_401() {
    let p = Prueba::nueva("sin_sesion").await;
    for (m, uri) in PROTEGIDAS {
        let cuerpo = (*m == "POST").then(|| json!({ "productId": "p-limo", "cantidad": 1 }));
        assert_eq!(p.pedir(50, m, uri, cuerpo.clone(), None).await.codigo, StatusCode::UNAUTHORIZED, "{m} {uri}");
        let falsa = Some("mesero=0000000000000000000000000000000000000000000000000000000000000000");
        assert_eq!(p.pedir(50, m, uri, cuerpo, falsa).await.codigo, StatusCode::UNAUTHORIZED, "{m} {uri} con token falso");
    }
    assert_eq!(uno::<i64>(&p.estado.pool, "SELECT COUNT(*) FROM pedidos").await, 0, "nada se escribió");
}

#[tokio::test]
async fn las_rutas_de_cobro_y_reportes_no_existen() {
    let p = Prueba::nueva("sin_cobro").await;
    let c = p.entrar().await;
    let cuerpo = Some(json!({}));
    for (m, uri) in [
        ("POST", "/api/mesas/m1/cobrar"),
        ("POST", "/api/cobrar"),
        ("POST", "/api/ventas"),
        ("GET", "/api/ventas"),
        ("GET", "/api/reportes"),
        ("GET", "/api/totales"),
        ("POST", "/api/platos/x/anular"),
        ("POST", "/api/mesas/m1/liberar"),
    ] {
        assert_eq!(p.pedir(50, m, uri, cuerpo.clone(), Some(&c)).await.codigo, StatusCode::NOT_FOUND, "{m} {uri}");
    }
    // Sobre un plato solo existen cantidad, nota y quitar (borradores).
    assert_eq!(p.pedir(50, "PUT", "/api/platos/x", cuerpo, Some(&c)).await.codigo, StatusCode::METHOD_NOT_ALLOWED);
}

#[tokio::test]
async fn entra_con_el_pin_hecho_por_pin_ts_y_la_cookie_es_segura() {
    let p = Prueba::nueva("entrar").await;
    let r = p.pedir(50, "POST", "/api/entrar", Some(json!({ "pin": "2580" })), None).await;
    assert_eq!(r.codigo, StatusCode::OK);
    assert_eq!(r.json["nombre"], "Juan");
    let cookie = r.cookie.unwrap();
    assert!(cookie.contains("HttpOnly") && cookie.contains("SameSite=Strict") && cookie.contains("Max-Age=50400"), "{cookie}");
    let c = cookie.split(';').next().unwrap();
    assert_eq!(p.pedir(50, "GET", "/api/sesion", None, Some(c)).await.json["nombre"], "Juan");
    // Un usuario desactivado no entra con su PIN.
    assert_eq!(p.pedir(51, "POST", "/api/entrar", Some(json!({ "pin": "1357" })), None).await.codigo, StatusCode::UNAUTHORIZED);
    // Si lo desactivan con la sesión abierta, la pierde.
    sqlx::query("UPDATE users SET activo = 0 WHERE id = 'u-juan'").execute(&p.estado.pool).await.unwrap();
    assert_eq!(p.pedir(50, "GET", "/api/mesas", None, Some(c)).await.codigo, StatusCode::UNAUTHORIZED);
    // Salir borra la sesión.
    sqlx::query("UPDATE users SET activo = 1 WHERE id = 'u-juan'").execute(&p.estado.pool).await.unwrap();
    assert_eq!(p.pedir(50, "POST", "/api/salir", None, Some(c)).await.codigo, StatusCode::NO_CONTENT);
    assert_eq!(p.pedir(50, "GET", "/api/sesion", None, Some(c)).await.codigo, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn cinco_pin_errados_bloquean_esa_ip_cinco_minutos() {
    let p = Prueba::nueva("bloqueo").await;
    for i in 1..=4 {
        let r = p.pedir(60, "POST", "/api/entrar", Some(json!({ "pin": "9999" })), None).await;
        assert_eq!(r.codigo, StatusCode::UNAUTHORIZED, "intento {i}");
    }
    let quinto = p.pedir(60, "POST", "/api/entrar", Some(json!({ "pin": "123" })), None).await;
    assert_eq!(quinto.codigo, StatusCode::TOO_MANY_REQUESTS, "el quinto (aunque sea mal escrito) bloquea");
    assert!(quinto.json["error"].as_str().unwrap().contains("Espera 5 min"));
    let correcto = p.pedir(60, "POST", "/api/entrar", Some(json!({ "pin": "2580" })), None).await;
    assert_eq!(correcto.codigo, StatusCode::TOO_MANY_REQUESTS, "bloqueada, ni con el PIN bueno");
    let otro = p.pedir(61, "POST", "/api/entrar", Some(json!({ "pin": "2580" })), None).await;
    assert_eq!(otro.codigo, StatusCode::OK, "otro celular entra normal");
}

#[tokio::test]
async fn rechaza_campos_de_mas_y_tamanos_absurdos() {
    let p = Prueba::nueva("validar").await;
    let extra = p.pedir(50, "POST", "/api/entrar", Some(json!({ "pin": "2580", "rol": "admin" })), None).await;
    assert_eq!(extra.codigo, StatusCode::BAD_REQUEST);
    let c = p.entrar().await;
    let agregar = |v: Value| async { p.pedir(50, "POST", "/api/mesas/m1/platos", Some(v), Some(&c)).await.codigo };
    assert_eq!(agregar(json!({ "productId": "p-limo", "cantidad": 1, "precio": 1 })).await, StatusCode::BAD_REQUEST, "el celular no manda precios");
    assert_eq!(agregar(json!({ "productId": "p-limo", "cantidad": 0 })).await, StatusCode::BAD_REQUEST);
    assert_eq!(agregar(json!({ "productId": "p-limo", "cantidad": 100 })).await, StatusCode::BAD_REQUEST);
    assert_eq!(agregar(json!({ "productId": "p-limo", "cantidad": 1.5 })).await, StatusCode::BAD_REQUEST);
    assert_eq!(agregar(json!({ "productId": "p-limo", "cantidad": 1, "nota": "x".repeat(501) })).await, StatusCode::BAD_REQUEST);
    let muchas: Vec<String> = (0..41).map(|i| format!("o{i}")).collect();
    assert_eq!(agregar(json!({ "productId": "p-limo", "cantidad": 1, "opciones": muchas })).await, StatusCode::BAD_REQUEST);
    assert_eq!(agregar(json!({ "productId": "../x", "cantidad": 1 })).await, StatusCode::NOT_FOUND);
    let enorme = json!({ "productId": "p-limo", "cantidad": 1, "nota": "x".repeat(9000) });
    assert_eq!(agregar(enorme).await, StatusCode::PAYLOAD_TOO_LARGE);
    assert_eq!(uno::<i64>(&p.estado.pool, "SELECT COUNT(*) FROM pedido_items").await, 0, "nada entró");
}

/// "Almuerzo + Res +2000": el servidor arma precio y detalle IDÉNTICOS a la caja
/// (los esperados salen de `armarLinea` de TS en casos_cruzados.json).
#[tokio::test]
async fn agregar_recalcula_precio_y_detalle_como_la_caja() {
    let casos: Value = serde_json::from_str(include_str!("casos_cruzados.json")).unwrap();
    let esperado = &casos["lineas"][0]["esperado"];
    assert_eq!(casos["lineas"][0]["caso"], "Almuerzo + Res +2000");
    let p = Prueba::nueva("precio").await;
    let c = p.entrar().await;
    let cuerpo = json!({ "productId": "p-alm", "cantidad": 2, "opciones": ["o-res", "o-ajiaco", "o-frijol"], "nota": "  sin   cebolla " });
    let r = p.pedir(50, "POST", "/api/mesas/m2/platos", Some(cuerpo), Some(&c)).await;
    assert_eq!(r.codigo, StatusCode::OK, "{:?}", r.json);
    let it = &r.json["items"][0];
    assert_eq!(it["precioUnit"].as_f64(), esperado["precioUnit"].as_f64());
    assert_eq!(it["detalle"], esperado["detalle"]);
    assert_eq!(it["nota"], "sin cebolla");
    assert_eq!(it["cantidad"], 2.0);
    assert_eq!(r.json["mesero"], "Juan", "quien abre la cuenta queda como mesero");
    let (precio, detalle): (f64, String) = sqlx::query_as("SELECT precio_unit, detalle FROM pedido_items").fetch_one(&p.estado.pool).await.unwrap();
    assert_eq!((Some(precio), Some(detalle.as_str())), (esperado["precioUnit"].as_f64(), esperado["detalle"].as_str()));
    assert_eq!(uno::<String>(&p.estado.pool, "SELECT mesero_id FROM pedidos").await, "u-juan");
    assert_eq!(*p.avisos.lock().unwrap(), vec![Cambio::Mesas], "la caja se entera");

    let pedir = |v: Value| async { p.pedir(50, "POST", "/api/mesas/m2/platos", Some(v), Some(&c)).await };
    let cerdo = pedir(json!({ "productId": "p-alm", "cantidad": 1, "opciones": ["o-cerdo", "o-ajiaco", "o-frijol"] })).await;
    assert_eq!((cerdo.codigo, cerdo.json["error"].as_str()), (StatusCode::BAD_REQUEST, Some("Hoy no hay \"Cerdo\".")));
    let apagado = pedir(json!({ "productId": "p-off", "cantidad": 1 })).await;
    assert_eq!(apagado.codigo, StatusCode::CONFLICT);
    assert_eq!(pedir(json!({ "productId": "p-gas", "cantidad": 1 })).await.codigo, StatusCode::CONFLICT, "agotado");
    assert_eq!(pedir(json!({ "productId": "no-existe", "cantidad": 1 })).await.codigo, StatusCode::NOT_FOUND);

    // Mala señal: el celular reintenta con el MISMO id → el plato no se repite.
    let mismo = json!({ "id": "8b0f6c1e-1111-4222-8333-944455556666", "productId": "p-limo", "cantidad": 1 });
    assert_eq!(pedir(mismo.clone()).await.codigo, StatusCode::OK);
    let otra_vez = pedir(mismo).await;
    assert_eq!(otra_vez.codigo, StatusCode::OK);
    assert_eq!(otra_vez.json["items"].as_array().unwrap().len(), 2, "Almuerzo + UNA limonada");
}

#[tokio::test]
async fn mesas_carta_y_borradores_del_mesero() {
    let p = Prueba::nueva("flujo").await;
    let c = p.entrar().await;
    let carta = p.pedir(50, "GET", "/api/carta", None, Some(&c)).await.json;
    let nombres: Vec<&str> = carta.as_array().unwrap().iter().map(|x| x["nombre"].as_str().unwrap()).collect();
    assert_eq!(nombres, ["Gaseosa", "Limonada", "Almuerzo del día"], "solo lo de hoy, por categoría");
    let prot = &carta[2]["grupos"][2];
    let ops: Vec<&str> = prot["opciones"].as_array().unwrap().iter().map(|o| o["nombre"].as_str().unwrap()).collect();
    assert_eq!(ops, ["Pollo", "Res"], "sin el cerdo que hoy no hay");
    assert_eq!(carta[0]["agotado"], true);

    let r = p.pedir(50, "POST", "/api/mesas/m1/platos", Some(json!({ "productId": "p-limo", "cantidad": 1 })), Some(&c)).await;
    let id = r.json["items"][0]["id"].as_str().unwrap().to_string();
    let plano = p.pedir(50, "GET", "/api/mesas", None, Some(&c)).await.json;
    assert_eq!((plano[0]["ocupada"].clone(), plano[0]["total"].clone(), plano[0]["sinEnviar"].clone()), (json!(true), json!(3500.0), json!(1)));
    assert_eq!(plano[1]["ocupada"], false);
    let cant = p.pedir(50, "POST", &format!("/api/platos/{id}/cantidad"), Some(json!({ "cantidad": 3 })), Some(&c)).await;
    assert_eq!(cant.codigo, StatusCode::NO_CONTENT);
    let nota = p.pedir(50, "POST", &format!("/api/platos/{id}/nota"), Some(json!({ "nota": "sin hielo" })), Some(&c)).await;
    assert_eq!(nota.codigo, StatusCode::NO_CONTENT);
    let env = p.pedir(50, "POST", "/api/mesas/m1/enviar", None, Some(&c)).await;
    assert_eq!(env.json["enviados"], 1);
    assert!(p.avisos.lock().unwrap().contains(&Cambio::Cocina), "despierta a la impresora");
    // Enviado: ya no se cambia ni se quita desde el celular.
    assert_eq!(p.pedir(50, "DELETE", &format!("/api/platos/{id}"), None, Some(&c)).await.codigo, StatusCode::CONFLICT);
    assert_eq!(p.pedir(50, "POST", &format!("/api/platos/{id}/cantidad"), Some(json!({ "cantidad": 1 })), Some(&c)).await.codigo, StatusCode::CONFLICT);
    let cuenta = p.pedir(50, "GET", "/api/mesas/m1/cuenta", None, Some(&c)).await.json;
    assert_eq!((cuenta["items"][0]["cantidad"].clone(), cuenta["items"][0]["estado"].clone()), (json!(3.0), json!("enviado")));
}

#[tokio::test]
async fn la_pagina_se_sirve_y_solo_por_ip() {
    let p = Prueba::nueva("pagina").await;
    let r = p.pedir(50, "GET", "/", None, None).await;
    let esperado = if super::pagina::hay_pagina() { StatusCode::OK } else { StatusCode::SERVICE_UNAVAILABLE };
    assert_eq!(r.codigo, esperado);
    assert_eq!(p.pedir(50, "GET", "/assets/..%2F..%2FCargo.toml", None, None).await.codigo, StatusCode::NOT_FOUND);
    let app = router(p.estado.clone()).layer(MockConnectInfo(SocketAddr::from(([192, 168, 1, 50], 1))));
    let req = Request::builder().uri("/api/mesas").header(header::HOST, "caja.atacante.com").body(Body::empty()).unwrap();
    assert_eq!(app.oneshot(req).await.unwrap().status(), StatusCode::MISDIRECTED_REQUEST);
    assert!(super::api::host_permitido("localhost:8787") && super::api::host_permitido("[::1]:8787"));
    assert!(super::api::host_permitido("10.0.0.3") && !super::api::host_permitido("negocia.local:8787"));
}

/// Para VER la página del mesero en un navegador con datos de prueba (base
/// temporal, nunca la de la caja). No corre con `cargo test`; a mano:
/// `cargo test servidor_de_muestra -- --ignored --nocapture` → http://localhost:8787 (PIN 2580).
#[tokio::test(flavor = "multi_thread")]
#[ignore]
async fn servidor_de_muestra() {
    let ruta = base("muestra").await;
    let (estado, _) = estado(&ruta).await;
    sqlx::raw_sql(
        "INSERT INTO mesas (id, nombre, orden) VALUES ('m4', 'Mesa 4', 4), ('m5', 'Barra 1', 5), ('m6', 'Para llevar', 6);
         INSERT INTO pedidos (id, mesa_id, mesero_id, estado, abierto_at) VALUES ('ped-m2', 'm2', 'u-ana', 'abierto', strftime('%s','now') * 1000 - 23 * 60000);
         INSERT INTO pedido_items (id, pedido_id, product_id, cantidad, precio_unit, detalle, estado, created_at, enviado_at)
           VALUES ('i1', 'ped-m2', 'p-alm', 2, 16000, 'Sopa de hoy: ajiaco · Ajiaco · Fríjol · Res (+$ 2.000)', 'enviado', 1, 1);
         INSERT INTO pedido_items (id, pedido_id, product_id, cantidad, precio_unit, nota, estado, created_at)
           VALUES ('i2', 'ped-m2', 'p-limo', 1, 3500, 'sin hielo', 'borrador', 2);",
    )
    .execute(&estado.pool)
    .await
    .unwrap();
    let puerto: u16 = std::env::var("MESEROS_PUERTO").ok().and_then(|p| p.parse().ok()).unwrap_or(super::PUERTO);
    let escucha = super::abrir_escucha(puerto).await.unwrap();
    println!("Mesero de muestra en http://localhost:{puerto} (PIN 2580) · base {}", ruta.display());
    let app = router(estado).into_make_service_with_connect_info::<SocketAddr>();
    let segundos = std::env::var("MESEROS_SEGUNDOS").ok().and_then(|s| s.parse().ok()).unwrap_or(900);
    let _ = tokio::time::timeout(std::time::Duration::from_secs(segundos), axum::serve(escucha, app)).await;
}

/// PRP-030 · Fase 6: un insumo de cocina (arroz) nunca llega al mesero: ni en
/// la carta (aunque esté activo, "hay hoy" y con stock) ni se puede pedir.
#[tokio::test]
async fn los_insumos_no_salen_en_la_carta_ni_se_piden() {
    let p = Prueba::nueva("insumos").await;
    sqlx::query(
        "INSERT INTO products (id, nombre, precio, created_at, maneja_stock, stock, es_insumo, unidad, categoria_id)
         VALUES ('p-arroz', 'Arroz', 0, 1, 1, 5000, 1, 'kg', 'c-pf')",
    )
    .execute(&p.estado.pool)
    .await
    .unwrap();
    let c = p.entrar().await;
    let carta = p.pedir(50, "GET", "/api/carta", None, Some(&c)).await.json;
    let nombres: Vec<&str> = carta.as_array().unwrap().iter().map(|x| x["nombre"].as_str().unwrap()).collect();
    assert_eq!(nombres, ["Gaseosa", "Limonada", "Almuerzo del día"], "sin el arroz");
    let r = p
        .pedir(50, "POST", "/api/mesas/m2/platos", Some(json!({ "productId": "p-arroz", "cantidad": 1 })), Some(&c))
        .await;
    assert_eq!(r.codigo, StatusCode::NOT_FOUND, "{:?}", r.json);
    assert_eq!(uno::<i64>(&p.estado.pool, "SELECT count(*) FROM pedido_items").await, 0);
}
