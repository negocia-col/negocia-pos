//! PRP-030 · Fase 5: pruebas del servidor de meseros contra una SQLite REAL
//! en un archivo temporal, con TODAS las migraciones de la caja.
//! Aquí: base de prueba (la usan también las pruebas de la API), escrituras a
//! la vez, envío a cocina y que el SQL sea el mismo de pedidos-sql.ts.

use super::api::{Cambio, Estado};
use super::pedidos::{self, NuevoPlato};
use super::{abrir_pool, pin};
use sqlx::{sqlite::SqliteConnectOptions, Connection, SqliteConnection, SqlitePool};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

pub type Avisos = Arc<Mutex<Vec<Cambio>>>;

/// Hash con pocas vueltas para usuarios de relleno (mismo formato que pin.ts).
pub fn hash_rapido(el_pin: &str) -> String {
    let sal = [7u8; 16];
    let mut h = [0u8; 32];
    pbkdf2::pbkdf2_hmac::<sha2::Sha256>(el_pin.as_bytes(), &sal, 1000, &mut h);
    let hex = |b: &[u8]| b.iter().map(|x| format!("{x:02x}")).collect::<String>();
    format!("pbkdf2$1000${}${}", hex(&sal), hex(&h))
}

/// La carta de prueba: "Almuerzo del día" con los grupos de `casos_cruzados.json`
/// (cerdo apagado hoy), una limonada, una gaseosa agotada y un plato apagado hoy.
fn semilla() -> String {
    let juan = pin::tests::caso_ts().hash; // PIN 2580, hecho por pin.ts
    format!(
        "INSERT INTO users (id, nombre, pin_hash, rol, activo, created_at) VALUES
           ('u-juan', 'Juan', '{juan}', 'vendedor', 1, 1),
           ('u-ana', 'Ana', '{ana}', 'admin', 1, 1),
           ('u-pedro', 'Pedro', '{pedro}', 'vendedor', 0, 1);
         INSERT INTO mesas (id, nombre, orden) VALUES ('m1', 'Mesa 1', 1), ('m2', 'Mesa 2', 2), ('m3', 'Mesa 3', 3);
         INSERT INTO categories (id, nombre) VALUES ('c-pf', 'Platos fuertes'), ('c-beb', 'Bebidas');
         INSERT INTO products (id, nombre, precio, created_at, maneja_stock, categoria_id, texto_del_dia) VALUES
           ('p-alm', 'Almuerzo del día', 14000, 1, 0, 'c-pf', 'Sopa de hoy: ajiaco'),
           ('p-limo', 'Limonada', 3500, 1, 0, 'c-beb', NULL);
         INSERT INTO products (id, nombre, precio, created_at, maneja_stock, stock, categoria_id) VALUES
           ('p-gas', 'Gaseosa', 3000, 1, 1, 0, 'c-beb');
         INSERT INTO products (id, nombre, precio, created_at, maneja_stock, disponible_hoy) VALUES
           ('p-off', 'Sancocho', 15000, 1, 0, 0);
         INSERT INTO grupos_opciones (id, product_id, nombre, obligatorio, max_escoger, orden) VALUES
           ('g-sopa', 'p-alm', 'Sopa', 1, 1, 0), ('g-princ', 'p-alm', 'Principio', 1, 1, 1),
           ('g-prot', 'p-alm', 'Proteína', 1, 1, 2), ('g-beb', 'p-alm', 'Bebida', 0, 2, 3);
         INSERT INTO opciones (id, grupo_id, nombre, precio_extra, disponible_hoy, orden) VALUES
           ('o-ajiaco', 'g-sopa', 'Ajiaco', 0, 1, 0), ('o-sin', 'g-sopa', 'Sin sopa', 0, 1, 1),
           ('o-frijol', 'g-princ', 'Fríjol', 0, 1, 0), ('o-lenteja', 'g-princ', 'Lenteja', 0, 1, 1),
           ('o-pollo', 'g-prot', 'Pollo', 0, 1, 0), ('o-res', 'g-prot', 'Res', 2000, 1, 1),
           ('o-cerdo', 'g-prot', 'Cerdo', 2000, 0, 2),
           ('o-mora', 'g-beb', 'Jugo de mora', 0, 1, 0), ('o-limo', 'g-beb', 'Limonada de coco', 1500, 1, 1);",
        ana = hash_rapido("4826"),
        pedro = hash_rapido("1357"),
    )
}

/// Archivo temporal nuevo con todas las migraciones reales y la semilla.
pub async fn base(nombre: &str) -> PathBuf {
    let ruta = std::env::temp_dir().join(format!("negocia_meseros_{nombre}_{}.db", std::process::id()));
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
    sqlx::raw_sql(&semilla()).execute(&mut c).await.unwrap();
    c.close().await.unwrap();
    ruta
}

/// Estado del servidor sobre la base, anotando los avisos a la caja.
pub async fn estado(ruta: &Path) -> (Arc<Estado>, Avisos) {
    let avisos: Avisos = Default::default();
    let a = avisos.clone();
    let pool = abrir_pool(ruta).await.unwrap();
    let al_cambiar = Box::new(move |c| a.lock().unwrap().push(c));
    (Arc::new(Estado { pool, sesiones: Default::default(), al_cambiar }), avisos)
}

pub async fn uno<T: for<'r> sqlx::Decode<'r, sqlx::Sqlite> + sqlx::Type<sqlx::Sqlite> + Send + Unpin>(
    pool: &SqlitePool,
    q: &str,
) -> T {
    sqlx::query_scalar(q).fetch_one(pool).await.unwrap()
}

pub fn plato(mesa: &str, producto: &str, opciones: &[&str], nota: Option<&str>) -> NuevoPlato {
    NuevoPlato {
        id: None,
        mesa_id: mesa.into(),
        product_id: producto.into(),
        cantidad: 1,
        opciones: opciones.iter().map(|s| s.to_string()).collect(),
        nota: nota.map(String::from),
    }
}

const LIMONADA: &[&str] = &[];

/// Dos meseros agregan a la MISMA mesa libre al mismo tiempo (dos tareas, cada
/// una con su propia conexión): queda UNA sola cuenta con los dos platos.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn dos_meseros_a_la_vez_abren_una_sola_cuenta() {
    let ruta = base("dos_meseros").await;
    let (a, b) = (abrir_pool(&ruta).await.unwrap(), abrir_pool(&ruta).await.unwrap());
    for mesa in ["m1", "m2", "m3"] {
        let (pa, pb) = (a.clone(), b.clone());
        let t1 = tokio::spawn(async move { pedidos::agregar(&pa, "u-juan", &plato(mesa, "p-limo", LIMONADA, None)).await });
        let t2 = tokio::spawn(async move { pedidos::agregar(&pb, "u-ana", &plato(mesa, "p-limo", LIMONADA, Some("sin hielo"))).await });
        let (r1, r2) = (t1.await.unwrap(), t2.await.unwrap());
        assert!(r1.is_ok() && r2.is_ok(), "los dos platos entran: {r1:?} {r2:?}");
        let q = format!("SELECT COUNT(*) FROM pedidos WHERE mesa_id = '{mesa}' AND estado = 'abierto'");
        assert_eq!(uno::<i64>(&a, &q).await, 1, "{mesa}: una sola cuenta");
        let q = format!("SELECT COUNT(*) FROM pedido_items i JOIN pedidos p ON p.id = i.pedido_id WHERE p.mesa_id = '{mesa}'");
        assert_eq!(uno::<i64>(&a, &q).await, 2, "{mesa}: con los dos platos");
    }
}

/// La caja (TS, por `aplicar_transaccion`) y el servidor escriben la misma base
/// a la vez: el que llega segundo ESPERA (busy_timeout) en vez de fallar.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn caja_y_servidor_escriben_a_la_vez_sin_chocar() {
    let ruta = base("caja_y_servidor").await;
    let pool = abrir_pool(&ruta).await.unwrap();
    // La caja tiene la base tomada para escribir 400 ms (una venta larga).
    let opts = SqliteConnectOptions::new().filename(&ruta).busy_timeout(Duration::from_secs(5));
    let mut caja = SqliteConnection::connect_with(&opts).await.unwrap();
    sqlx::query("BEGIN IMMEDIATE").execute(&mut caja).await.unwrap();
    sqlx::query("INSERT INTO mesas (id, nombre) VALUES ('m9', 'Mesa 9')").execute(&mut caja).await.unwrap();
    let p = pool.clone();
    let mesero = tokio::spawn(async move { pedidos::agregar(&p, "u-juan", &plato("m1", "p-limo", LIMONADA, None)).await });
    tokio::time::sleep(Duration::from_millis(400)).await;
    sqlx::query("COMMIT").execute(&mut caja).await.unwrap();
    assert!(mesero.await.unwrap().is_ok(), "el mesero esperó a la caja y guardó");

    // Ráfaga: 15 escrituras de la caja (el mismo camino que ejecutar_transaccion) y 15 del mesero.
    let mut tareas = Vec::new();
    for i in 0..15 {
        let r = ruta.clone();
        tareas.push(tokio::spawn(async move {
            let s = crate::Sentencia { sql: "INSERT INTO mesas (id, nombre) VALUES (?, ?)".into(), params: vec![format!("x{i}").into(), format!("Extra {i}").into()] };
            crate::aplicar_transaccion(&r, &[s]).await.map(|_| ()).map_err(|e| e.to_string())
        }));
        let p = pool.clone();
        tareas.push(tokio::spawn(async move {
            pedidos::agregar(&p, "u-juan", &plato("m2", "p-limo", LIMONADA, None)).await.map(|_| ()).map_err(|f| f.mensaje)
        }));
    }
    for t in tareas {
        assert_eq!(t.await.unwrap(), Ok(()));
    }
    assert_eq!(uno::<i64>(&pool, "SELECT COUNT(*) FROM mesas WHERE id LIKE 'x%'").await, 15);
    assert_eq!(uno::<i64>(&pool, "SELECT COUNT(*) FROM pedido_items i JOIN pedidos p ON p.id = i.pedido_id WHERE p.mesa_id = 'm2'").await, 15);
}

/// Enviar a cocina encola UNA comanda solo con lo nuevo; repetir no saca otro
/// papel; lo que llega después sale como ADICIÓN sin repetir lo anterior.
#[tokio::test]
async fn enviar_encola_una_comanda_solo_con_lo_nuevo() {
    let ruta = base("enviar").await;
    let pool = abrir_pool(&ruta).await.unwrap();
    let alm = ["o-ajiaco", "o-frijol", "o-res"];
    pedidos::agregar(&pool, "u-juan", &plato("m1", "p-alm", &alm, Some("sin cebolla"))).await.unwrap();
    pedidos::agregar(&pool, "u-ana", &plato("m1", "p-limo", LIMONADA, None)).await.unwrap();
    assert_eq!(pedidos::enviar(&pool, "m1").await.unwrap(), 2);
    assert_eq!(pedidos::enviar(&pool, "m1").await.unwrap(), 0, "un segundo toque no envía nada");
    assert_eq!(uno::<i64>(&pool, "SELECT COUNT(*) FROM comandas").await, 1);
    let texto: String = uno(&pool, "SELECT texto FROM comandas WHERE tipo = 'nueva'").await;
    assert!(texto.starts_with("## MESA 1\nMesero: Juan\n"), "{texto}");
    assert!(texto.contains("## 1 x Almuerzo del día\n  Sopa de hoy: ajiaco\n  Ajiaco\n  Fríjol\n  Res\n!! NOTA: sin cebolla"));

    pedidos::agregar(&pool, "u-ana", &plato("m1", "p-alm", &["o-sin", "o-lenteja", "o-pollo"], None)).await.unwrap();
    assert_eq!(pedidos::enviar(&pool, "m1").await.unwrap(), 1);
    let adicion: String = uno(&pool, "SELECT texto FROM comandas WHERE tipo = 'adicion'").await;
    assert!(adicion.starts_with("## ADICIÓN MESA 1\nMesero: Juan"), "{adicion}");
    assert!(adicion.contains("Lenteja") && !adicion.contains("Limonada") && !adicion.contains("Fríjol"), "solo lo nuevo: {adicion}");
    let sin_comanda: i64 = uno(&pool, "SELECT COUNT(*) FROM pedido_items WHERE estado <> 'enviado' OR comanda_id IS NULL").await;
    assert_eq!(sin_comanda, 0);
    assert_eq!(uno::<i64>(&pool, "SELECT COUNT(*) FROM comandas WHERE impresa = 0").await, 2, "quedan en la cola para el trabajador");
}

/// Las guardias del envío (copiadas de pedidos-sql.ts): si un plato cambió desde
/// que se leyó, no se guarda NADA (ni comanda ni platos enviados).
#[tokio::test]
async fn envio_con_un_plato_cambiado_no_guarda_nada() {
    let ruta = base("guardia").await;
    let pool = abrir_pool(&ruta).await.unwrap();
    pedidos::agregar(&pool, "u-juan", &plato("m1", "p-limo", LIMONADA, None)).await.unwrap();
    let id = pedidos::agregar(&pool, "u-juan", &plato("m1", "p-limo", LIMONADA, Some("sin hielo"))).await.unwrap();
    // Entre la lectura y la transacción, la caja cambia la nota de un plato.
    let r = pedidos::enviar_con(&pool, "m1", || {
        let (p, i) = (pool.clone(), id.clone());
        async move { pedidos::cambiar_nota(&p, &i, Some("con hielo")).await.unwrap() }
    })
    .await;
    assert_eq!(r.unwrap_err().estado, 409);
    assert_eq!(uno::<i64>(&pool, "SELECT COUNT(*) FROM comandas").await, 0);
    assert_eq!(uno::<i64>(&pool, "SELECT COUNT(*) FROM pedido_items WHERE estado = 'borrador'").await, 2);
    assert_eq!(pedidos::enviar(&pool, "m1").await.unwrap(), 2, "al volver a enviar, sale con la nota nueva");
    let texto: String = uno(&pool, "SELECT texto FROM comandas").await;
    assert!(texto.contains("NOTA: con hielo"));
}

/// Normaliza espacios para comparar SQL.
fn plano(t: &str) -> String {
    t.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// El SQL del servidor es EL MISMO de la caja (pedidos-sql.ts, la fuente única).
#[test]
fn las_sentencias_son_las_de_pedidos_sql_ts() {
    let ts = std::fs::read_to_string(
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../src/features/restaurante/services/pedidos-sql.ts"),
    )
    .unwrap();
    let abierta = "SELECT id FROM pedidos WHERE mesa_id = ? AND estado = 'abierto'";
    assert!(ts.contains(&format!("const ABIERTA = \"{abierta}\"")));
    let ts = plano(&ts.replace("${ABIERTA}", abierta));
    for s in [
        pedidos::SQL_ABRIR_CUENTA,
        pedidos::SQL_AGREGAR_ITEM,
        pedidos::SQL_CANTIDAD,
        pedidos::SQL_NOTA,
        pedidos::SQL_QUITAR,
        pedidos::SQL_COMANDA,
        pedidos::SQL_ENVIAR_PLATO,
        pedidos::SQL_VERIFICAR,
    ] {
        // Completa, entre comillas: un pedazo de una sentencia de la caja no cuenta.
        let entera = ['"', '`'].iter().any(|q| ts.contains(&format!("{q}{}{q}", plano(s))));
        assert!(entera, "no está igual en pedidos-sql.ts:\n{s}");
    }
}

#[tokio::test]
async fn el_puerto_ocupado_se_dice_en_palabras() {
    let ocupado = tokio::net::TcpListener::bind(("0.0.0.0", 0)).await.unwrap();
    let puerto = ocupado.local_addr().unwrap().port();
    let e = super::abrir_escucha(puerto).await.unwrap_err();
    assert!(e.starts_with(&format!("El puerto {puerto} ya lo está usando otro programa")), "{e}");
}
