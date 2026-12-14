use sqlx::{
    sqlite::{SqliteConnectOptions, SqliteJournalMode},
    Connection, SqliteConnection,
};
use tauri::Manager;
use tauri_plugin_sql::{Migration, MigrationKind};

mod impresion;
mod servidor_local;

/// Ruta del archivo de base de datos en el disco del cliente.
fn ruta_db(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    Ok(dir.join("negocia.db"))
}

/// Una sentencia SQL con sus parámetros (los genera Drizzle con `.toSQL()`).
#[derive(serde::Deserialize)]
struct Sentencia {
    sql: String,
    params: Vec<serde_json::Value>,
}

/// Núcleo de la transacción atómica: abre la base en `ruta`, ejecuta todas las
/// sentencias dentro de una transacción y hace commit. Si alguna falla, retorna
/// Err y la transacción se descarta (rollback). Separado del comando para poder
/// probarlo con una base temporal.
async fn aplicar_transaccion(
    ruta: &std::path::Path,
    sentencias: &[Sentencia],
) -> Result<(), String> {
    let opciones = SqliteConnectOptions::new()
        .filename(ruta)
        .foreign_keys(true)
        .busy_timeout(std::time::Duration::from_secs(5));
    let mut conn = SqliteConnection::connect_with(&opciones)
        .await
        .map_err(|e| e.to_string())?;
    let mut tx = conn.begin().await.map_err(|e| e.to_string())?;
    for s in sentencias {
        let mut q = sqlx::query(&s.sql);
        for p in &s.params {
            q = match p {
                serde_json::Value::Null => q.bind(None::<String>),
                serde_json::Value::Bool(b) => q.bind(*b),
                serde_json::Value::String(t) => q.bind(t.clone()),
                serde_json::Value::Number(n) => {
                    if let Some(i) = n.as_i64() {
                        q.bind(i)
                    } else if let Some(f) = n.as_f64() {
                        q.bind(f)
                    } else {
                        return Err("Número de parámetro fuera de rango".to_string());
                    }
                }
                _ => return Err("Tipo de parámetro no soportado".to_string()),
            };
        }
        q.execute(&mut *tx).await.map_err(|e| e.to_string())?;
    }
    tx.commit().await.map_err(|e| e.to_string())?;
    Ok(())
}

/// Ejecuta varias sentencias como UNA sola transacción atómica: o se aplican
/// todas, o ninguna. Es el blindaje de venta/abono/devolución — si el PC se
/// apaga a media operación, la base NO queda a medias (rollback automático).
#[tauri::command]
async fn ejecutar_transaccion(
    app: tauri::AppHandle,
    sentencias: Vec<Sentencia>,
) -> Result<(), String> {
    let ruta = ruta_db(&app)?;
    aplicar_transaccion(&ruta, &sentencias).await
}

/// Borra un archivo de respaldo si existe (VACUUM INTO falla si el destino ya
/// está creado). Solo acepta archivos `.db`: el comando no puede usarse para
/// borrar otros archivos del equipo.
#[tauri::command]
fn borrar_archivo(ruta: String) -> Result<(), String> {
    let p = std::path::Path::new(&ruta);
    let es_db = p
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("db"))
        .unwrap_or(false);
    if !es_db {
        return Err("Solo se pueden reemplazar archivos de respaldo (.db).".to_string());
    }
    if p.exists() {
        std::fs::remove_file(p).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Quita de la copia en `ruta` la conexión con la nube (`cloud_link` guarda el
/// token en texto plano) para que no viaje en un respaldo que sale del equipo.
/// Abre SOLO ese archivo (sin crearlo), con `secure_delete` para que el token no
/// quede en páginas libres, y compacta con VACUUM. Separado del comando para
/// poder probarlo con una base temporal.
async fn borrar_vinculo_nube(ruta: &std::path::Path) -> Result<(), String> {
    let opciones = SqliteConnectOptions::new()
        .filename(ruta)
        .create_if_missing(false)
        // La copia de VACUUM INTO no está en WAL: no la convertimos ni dejamos -wal/-shm.
        .journal_mode(SqliteJournalMode::Delete)
        .busy_timeout(std::time::Duration::from_secs(5));
    let mut conn = SqliteConnection::connect_with(&opciones)
        .await
        .map_err(|e| e.to_string())?;
    sqlx::query("PRAGMA secure_delete = ON")
        .execute(&mut conn)
        .await
        .map_err(|e| e.to_string())?;
    sqlx::query("DELETE FROM cloud_link")
        .execute(&mut conn)
        .await
        .map_err(|e| e.to_string())?;
    sqlx::query("VACUUM")
        .execute(&mut conn)
        .await
        .map_err(|e| e.to_string())?;
    conn.close().await.map_err(|e| e.to_string())?;
    Ok(())
}

/// Deja un respaldo manual sin la conexión con la nube. Solo acepta archivos
/// `.db` (igual que `borrar_archivo`). NO se usa en los respaldos automáticos,
/// que se quedan en el equipo.
#[tauri::command]
async fn limpiar_respaldo(ruta: String) -> Result<(), String> {
    let p = std::path::Path::new(&ruta);
    let es_db = p
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("db"))
        .unwrap_or(false);
    if !es_db {
        return Err("Solo se pueden limpiar archivos de respaldo (.db).".to_string());
    }
    borrar_vinculo_nube(p).await
}

/// Confirma que el archivo elegido es realmente una base SQLite (empieza con la
/// firma "SQLite format 3"). Evita restaurar un archivo equivocado o dañado y
/// perder los datos del negocio. Se llama ANTES de cerrar la base actual.
fn es_sqlite_valido(ruta: &std::path::Path) -> Result<(), String> {
    use std::io::Read;
    let mut f = std::fs::File::open(ruta)
        .map_err(|_| "No se pudo abrir el archivo de respaldo.".to_string())?;
    let mut cabecera = [0u8; 16];
    f.read_exact(&mut cabecera)
        .map_err(|_| "El archivo de respaldo está vacío o dañado.".to_string())?;
    if cabecera != *b"SQLite format 3\0" {
        return Err("El archivo elegido no es un respaldo válido de NegocIA.".to_string());
    }
    Ok(())
}

/// Confirma que el archivo es una base de NegocIA: abre la base en SOLO LECTURA
/// y revisa que existan las tablas `sales` y `users`. Así no se restaura una
/// base SQLite cualquiera (que tendría la cabecera correcta pero otros datos).
async fn es_respaldo_negocia(ruta: &std::path::Path) -> Result<(), String> {
    const MENSAJE: &str = "El archivo elegido no es un respaldo válido de NegocIA.";
    // immutable: no crea ni exige archivos -wal/-shm al lado del respaldo, así
    // también se puede leer desde una USB protegida contra escritura.
    let opciones = SqliteConnectOptions::new()
        .filename(ruta)
        .read_only(true)
        .immutable(true);
    let mut conn = SqliteConnection::connect_with(&opciones)
        .await
        .map_err(|_| MENSAJE.to_string())?;
    let tablas: Vec<String> = sqlx::query_scalar(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('sales', 'users')",
    )
    .fetch_all(&mut conn)
    .await
    .map_err(|_| MENSAJE.to_string())?;
    let _ = conn.close().await;
    if !(tablas.iter().any(|t| t == "sales") && tablas.iter().any(|t| t == "users")) {
        return Err(MENSAJE.to_string());
    }
    Ok(())
}

/// Verifica un respaldo sin tocar nada. Si falla, el frontend aborta antes de
/// cerrar la base, así la app sigue funcionando con los datos intactos.
#[tauri::command]
async fn verificar_respaldo(origen: String) -> Result<(), String> {
    let origen_path = std::path::Path::new(&origen);
    es_sqlite_valido(origen_path)?;
    es_respaldo_negocia(origen_path).await
}

/// Reemplaza la base actual con un archivo de respaldo. Quita WAL/SHM viejos
/// para que SQLite reconstruya el estado desde el respaldo al reabrir.
/// Antes de reemplazar, guarda una copia de seguridad de la base actual.
#[tauri::command]
async fn restaurar_db(app: tauri::AppHandle, origen: String) -> Result<(), String> {
    let origen_path = std::path::Path::new(&origen);
    es_sqlite_valido(origen_path)?;
    es_respaldo_negocia(origen_path).await?;
    let destino = ruta_db(&app)?;
    let dir = destino
        .parent()
        .ok_or_else(|| "No se encontró la carpeta de datos".to_string())?;
    // Red de seguridad: conservamos la base anterior por si el respaldo no sirve.
    if destino.exists() {
        let copia = dir.join("negocia.db.anterior");
        std::fs::copy(&destino, &copia)
            .map_err(|e| format!("No se pudo proteger la base actual: {e}"))?;
    }
    for ext in ["negocia.db-wal", "negocia.db-shm"] {
        let p = dir.join(ext);
        if p.exists() {
            let _ = std::fs::remove_file(&p);
        }
    }
    std::fs::copy(&origen, &destino).map_err(|e| e.to_string())?;
    Ok(())
}

/// Reinicia la aplicación (necesario tras restaurar para recargar la base).
#[tauri::command]
fn reiniciar_app(app: tauri::AppHandle) {
    app.restart();
}

/// Carpeta de respaldos automáticos diarios (dentro de los datos de la app).
fn ruta_respaldos_auto(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| e.to_string())?
        .join("respaldos-auto");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// Prepara el respaldo automático del día: si el de hoy ya existe devuelve None;
/// si falta, borra los más viejos (deja 6 + el que se va a crear = 7) y devuelve
/// la ruta donde el frontend debe crear la copia (VACUUM INTO desde la conexión viva).
#[tauri::command]
fn preparar_respaldo_auto(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let dir = ruta_respaldos_auto(&app)?;
    // Fecha local del PC del negocio (app offline: esa ES la fecha del local).
    let hoy = chrono::Local::now().format("%Y-%m-%d").to_string();
    let destino = dir.join(format!("auto-{hoy}.db"));
    if destino.exists() {
        return Ok(None);
    }
    // Rotación: conservar solo los 6 más recientes (el de hoy será el séptimo).
    let mut respaldos: Vec<std::path::PathBuf> = std::fs::read_dir(&dir)
        .map_err(|e| e.to_string())?
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .map(|n| n.starts_with("auto-") && n.ends_with(".db"))
                .unwrap_or(false)
        })
        .collect();
    respaldos.sort(); // el nombre lleva la fecha → orden alfabético = cronológico
    while respaldos.len() > 6 {
        let viejo = respaldos.remove(0);
        let _ = std::fs::remove_file(viejo);
    }
    Ok(Some(destino.to_string_lossy().into_owned()))
}

/// Lista los respaldos automáticos existentes (nombre y tamaño), recientes primero.
#[tauri::command]
fn listar_respaldos_auto(app: tauri::AppHandle) -> Result<Vec<(String, u64)>, String> {
    let dir = ruta_respaldos_auto(&app)?;
    let mut filas: Vec<(String, u64)> = std::fs::read_dir(&dir)
        .map_err(|e| e.to_string())?
        .flatten()
        .filter_map(|e| {
            let nombre = e.file_name().to_str()?.to_string();
            if !nombre.starts_with("auto-") || !nombre.ends_with(".db") {
                return None;
            }
            let bytes = e.metadata().ok()?.len();
            Some((nombre, bytes))
        })
        .collect();
    filas.sort_by(|a, b| b.0.cmp(&a.0));
    Ok(filas)
}

/// Abre la carpeta de respaldos automáticos en el explorador de archivos,
/// para que el dueño pueda copiarlos a una USB fácilmente.
#[tauri::command]
fn abrir_carpeta_respaldos(app: tauri::AppHandle) -> Result<(), String> {
    let dir = ruta_respaldos_auto(&app)?;
    #[cfg(target_os = "macos")]
    let programa = "open";
    #[cfg(target_os = "windows")]
    let programa = "explorer";
    #[cfg(target_os = "linux")]
    let programa = "xdg-open";
    std::process::Command::new(programa)
        .arg(&dir)
        .spawn()
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let migrations = vec![
        Migration {
            version: 1,
            description: "initial_schema",
            sql: include_str!("../migrations/0001_initial.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 2,
            description: "caja_base",
            sql: include_str!("../migrations/0002_caja.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 3,
            description: "arqueo_caja",
            sql: include_str!("../migrations/0003_arqueo.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 4,
            description: "devolucion_vendedor",
            sql: include_str!("../migrations/0004_devolucion_vendedor.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 5,
            description: "sync_puente",
            sql: include_str!("../migrations/0005_sync.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 6,
            description: "sync_facetas",
            sql: include_str!("../migrations/0006_sync_facetas.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 7,
            description: "arqueo_desglose",
            sql: include_str!("../migrations/0007_arqueo_desglose.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 8,
            description: "negocio_consecutivos_licencia",
            sql: include_str!("../migrations/0008_negocio_consecutivos.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 9,
            description: "formas_de_cobro",
            sql: include_str!("../migrations/0009_formas_de_cobro.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 10,
            description: "indices",
            sql: include_str!("../migrations/0010_indices.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 11,
            description: "costo_venta",
            sql: include_str!("../migrations/0011_costo_venta.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 12,
            description: "serie_caja",
            sql: include_str!("../migrations/0012_serie_caja.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 13,
            description: "movimientos_stock",
            sql: include_str!("../migrations/0013_movimientos_stock.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 14,
            description: "bajada",
            sql: include_str!("../migrations/0014_bajada.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 15,
            description: "recibo_web",
            sql: include_str!("../migrations/0015_recibo_web.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 16,
            description: "fiados_dos_vias",
            sql: include_str!("../migrations/0016_fiados_dos_vias.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 17,
            description: "abonos_intentos",
            sql: include_str!("../migrations/0017_abonos_intentos.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 18,
            description: "restaurante",
            sql: include_str!("../migrations/0018_restaurante.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 19,
            description: "carta_opciones",
            sql: include_str!("../migrations/0019_carta_opciones.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 20,
            description: "mesas_pedidos",
            sql: include_str!("../migrations/0020_mesas_pedidos.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 21,
            description: "comandas",
            sql: include_str!("../migrations/0021_comandas.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 22,
            description: "meseros_celular",
            sql: include_str!("../migrations/0022_meseros_celular.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 23,
            description: "insumos",
            sql: include_str!("../migrations/0023_insumos.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 24,
            description: "domicilios",
            sql: include_str!("../migrations/0024_domicilios.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 25,
            description: "controles",
            sql: include_str!("../migrations/0025_controles.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 26,
            description: "controles_fotos",
            sql: include_str!("../migrations/0026_controles_fotos.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 27,
            description: "producto_foto",
            sql: include_str!("../migrations/0027_producto_foto.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 28,
            description: "pagos_recibidos",
            sql: include_str!("../migrations/0028_pagos_recibidos.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 29,
            description: "ventas_esperando_pago",
            sql: include_str!("../migrations/0029_ventas_esperando_pago.sql"),
            kind: MigrationKind::Up,
        },
    ];

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_http::init())
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations("sqlite:negocia.db", migrations)
                .build(),
        )
        // PRP-030 f4: el trabajador que imprime las comandas (uno solo, en segundo plano).
        .setup(|app| {
            let ruta = ruta_db(app.handle())?;
            impresion::iniciar(app.handle(), ruta.clone());
            // PRP-030 f5: el servidor de meseros arranca apagado; la caja lo
            // prende con `meseros_sincronizar` cuando la base ya está migrada.
            servidor_local::iniciar(app.handle(), ruta);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            borrar_archivo,
            limpiar_respaldo,
            verificar_respaldo,
            restaurar_db,
            reiniciar_app,
            ejecutar_transaccion,
            preparar_respaldo_auto,
            listar_respaldos_auto,
            abrir_carpeta_respaldos,
            impresion::probar_impresora,
            impresion::despertar_impresion,
            servidor_local::meseros_sincronizar,
            servidor_local::meseros_conexion
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::{aplicar_transaccion, borrar_vinculo_nube, Sentencia};
    use serde_json::json;
    use sqlx::{sqlite::SqliteConnectOptions, Connection, Row, SqliteConnection};

    async fn abrir(ruta: &std::path::Path) -> SqliteConnection {
        let opts = SqliteConnectOptions::new()
            .filename(ruta)
            .create_if_missing(true);
        SqliteConnection::connect_with(&opts).await.unwrap()
    }

    fn sent(sql: &str, params: Vec<serde_json::Value>) -> Sentencia {
        Sentencia {
            sql: sql.to_string(),
            params,
        }
    }

    /// Verifica el blindaje: una transacción válida se guarda completa (commit),
    /// y una que falla a la mitad NO deja nada a medias (rollback).
    #[tokio::test]
    async fn commit_y_rollback() {
        let ruta = std::env::temp_dir().join(format!("negocia_test_{}.db", std::process::id()));
        let _ = std::fs::remove_file(&ruta);

        // Esquema mínimo + un producto con stock 10.
        {
            let mut c = abrir(&ruta).await;
            sqlx::query("CREATE TABLE products(id TEXT PRIMARY KEY, stock REAL NOT NULL)")
                .execute(&mut c)
                .await
                .unwrap();
            sqlx::query("CREATE TABLE sales(id TEXT PRIMARY KEY, total REAL NOT NULL)")
                .execute(&mut c)
                .await
                .unwrap();
            sqlx::query("INSERT INTO products(id, stock) VALUES ('p1', 10)")
                .execute(&mut c)
                .await
                .unwrap();
        }

        // 1) Camino feliz: venta + descuento de stock → commit.
        aplicar_transaccion(
            &ruta,
            &[
                sent(
                    "INSERT INTO sales(id, total) VALUES (?, ?)",
                    vec![json!("v1"), json!(1500)],
                ),
                sent(
                    "UPDATE products SET stock = MAX(0, stock - ?) WHERE id = ?",
                    vec![json!(3), json!("p1")],
                ),
            ],
        )
        .await
        .unwrap();

        // 2) Fallo a media transacción: la 2ª sentencia es inválida → rollback total.
        let resultado = aplicar_transaccion(
            &ruta,
            &[
                sent(
                    "INSERT INTO sales(id, total) VALUES (?, ?)",
                    vec![json!("v2"), json!(9999)],
                ),
                sent("UPDATE tabla_que_no_existe SET x = 1", vec![]),
            ],
        )
        .await;
        assert!(resultado.is_err(), "la transacción inválida debió fallar");

        // La v1 quedó, la v2 NO, y el stock refleja solo la venta válida (10 − 3 = 7).
        let mut c = abrir(&ruta).await;
        let ventas: i64 = sqlx::query("SELECT COUNT(*) AS n FROM sales")
            .fetch_one(&mut c)
            .await
            .unwrap()
            .get("n");
        let hay_v2: i64 = sqlx::query("SELECT COUNT(*) AS n FROM sales WHERE id = 'v2'")
            .fetch_one(&mut c)
            .await
            .unwrap()
            .get("n");
        let stock: f64 = sqlx::query("SELECT stock AS s FROM products WHERE id = 'p1'")
            .fetch_one(&mut c)
            .await
            .unwrap()
            .get("s");

        assert_eq!(ventas, 1, "solo debe existir la venta del commit");
        assert_eq!(hay_v2, 0, "la venta del rollback NO debe existir");
        assert_eq!(stock, 7.0, "el stock no debió cambiar en el rollback");

        drop(c);
        let _ = std::fs::remove_file(&ruta);
    }

    /// El respaldo que sale del equipo no debe llevar el token de la nube: la
    /// limpieza vacía `cloud_link` y el token no queda ni en el archivo.
    #[tokio::test]
    async fn limpiar_respaldo_quita_el_token() {
        let ruta = std::env::temp_dir().join(format!("negocia_limpiar_{}.db", std::process::id()));
        let _ = std::fs::remove_file(&ruta);
        let token = "TOKEN-SECRETO-DE-PRUEBA-0123456789";

        {
            let mut c = abrir(&ruta).await;
            sqlx::query("CREATE TABLE cloud_link(id INTEGER PRIMARY KEY, service_token TEXT NOT NULL)")
                .execute(&mut c)
                .await
                .unwrap();
            sqlx::query("INSERT INTO cloud_link(id, service_token) VALUES (1, ?)")
                .bind(token)
                .execute(&mut c)
                .await
                .unwrap();
            sqlx::query("CREATE TABLE products(id TEXT PRIMARY KEY)")
                .execute(&mut c)
                .await
                .unwrap();
            sqlx::query("INSERT INTO products(id) VALUES ('p1')")
                .execute(&mut c)
                .await
                .unwrap();
        }

        borrar_vinculo_nube(&ruta).await.unwrap();

        let mut c = abrir(&ruta).await;
        let vinculos: i64 = sqlx::query("SELECT COUNT(*) AS n FROM cloud_link")
            .fetch_one(&mut c)
            .await
            .unwrap()
            .get("n");
        let productos: i64 = sqlx::query("SELECT COUNT(*) AS n FROM products")
            .fetch_one(&mut c)
            .await
            .unwrap()
            .get("n");
        drop(c);
        assert_eq!(vinculos, 0, "cloud_link debe quedar vacía");
        assert_eq!(productos, 1, "el resto de los datos no se toca");
        let bytes = std::fs::read(&ruta).unwrap();
        assert!(
            !bytes.windows(token.len()).any(|w| w == token.as_bytes()),
            "el token no debe quedar en el archivo"
        );

        // Un archivo que no existe no se crea.
        let falta = std::env::temp_dir().join("negocia_no_existe_limpiar.db");
        let _ = std::fs::remove_file(&falta);
        assert!(borrar_vinculo_nube(&falta).await.is_err());
        assert!(!falta.exists());

        for ext in ["", "-wal", "-shm"] {
            let _ = std::fs::remove_file(format!("{}{}", ruta.display(), ext));
        }
    }

    /// PRP-030 · Fase 3: el cobro de una mesa tal como lo repetirá el servidor
    /// local de la fase 5 (mismo SQL que pedidos-sql.ts). Con TODAS las
    /// migraciones reales y llaves foráneas: cobrar dos veces la misma cuenta
    /// crea UNA sola venta (la segunda transacción se cae entera).
    #[tokio::test]
    async fn cobrar_mesa_dos_veces_crea_una_sola_venta() {
        let ruta = std::env::temp_dir().join(format!("negocia_mesa_{}.db", std::process::id()));
        let _ = std::fs::remove_file(&ruta);
        {
            let mut c = abrir(&ruta).await;
            let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("migrations");
            let mut archivos: Vec<_> = std::fs::read_dir(&dir)
                .unwrap()
                .filter_map(|e| e.ok().map(|e| e.path()))
                .filter(|p| p.extension().map(|x| x == "sql").unwrap_or(false))
                .collect();
            archivos.sort();
            for f in archivos {
                sqlx::raw_sql(&std::fs::read_to_string(f).unwrap())
                    .execute(&mut c)
                    .await
                    .unwrap();
            }
            sqlx::raw_sql(
                "INSERT INTO mesas (id, nombre) VALUES ('m1', 'Mesa 1');
                 INSERT INTO products (id, nombre, precio, created_at, maneja_stock) VALUES ('p1', 'Almuerzo', 14000, 1, 0);
                 INSERT INTO pedidos (id, mesa_id, estado, abierto_at) VALUES ('ped1', 'm1', 'abierto', 1);
                 INSERT INTO pedido_items (id, pedido_id, product_id, cantidad, precio_unit, estado, created_at)
                   VALUES ('it1', 'ped1', 'p1', 1, 14000, 'enviado', 1);",
            )
            .execute(&mut c)
            .await
            .unwrap();
        }
        let cobro = |venta: &str| {
            vec![
                sent(
                    "UPDATE pedidos SET estado = 'cobrado', venta_id = ?, cerrado_at = ?
                     WHERE id = ? AND estado = 'abierto'
                       AND (SELECT COUNT(*) FROM pedido_items WHERE pedido_id = ? AND estado <> 'anulado') = ?
                       AND (SELECT ROUND(COALESCE(SUM(cantidad * precio_unit), 0), 2) FROM pedido_items
                            WHERE pedido_id = ? AND (estado = 'enviado' OR (? = 1 AND estado = 'borrador'))) = ROUND(?, 2)",
                    vec![json!(venta), json!(2), json!("ped1"), json!("ped1"), json!(1), json!("ped1"), json!(1), json!(14000)],
                ),
                sent(
                    "INSERT INTO sales (id, fecha, total, metodo_pago, mesa_nombre, propina)
                     VALUES (?, 2, 14000, 'efectivo', 'Mesa 1',
                       (SELECT ? FROM pedidos WHERE id = ? AND estado = 'cobrado' AND venta_id = ?))",
                    vec![json!(venta), json!(1400), json!("ped1"), json!(venta)],
                ),
            ]
        };
        aplicar_transaccion(&ruta, &cobro("v1")).await.unwrap();
        let segunda = aplicar_transaccion(&ruta, &cobro("v2")).await;
        assert!(segunda.is_err(), "cobrar otra vez la misma cuenta debió fallar");

        let mut c = abrir(&ruta).await;
        let ventas: i64 = sqlx::query("SELECT COUNT(*) AS n FROM sales")
            .fetch_one(&mut c)
            .await
            .unwrap()
            .get("n");
        let (venta, propina): (String, f64) =
            sqlx::query_as("SELECT p.venta_id, s.propina FROM pedidos p JOIN sales s ON s.id = p.venta_id")
                .fetch_one(&mut c)
                .await
                .unwrap();
        assert_eq!(ventas, 1, "solo debe existir la venta del primer cobro");
        assert_eq!(venta, "v1");
        assert_eq!(propina, 1400.0);
        drop(c);
        let _ = std::fs::remove_file(&ruta);
    }
}
