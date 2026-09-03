use sqlx::{sqlite::SqliteConnectOptions, Connection, SqliteConnection};
use tauri::Manager;
use tauri_plugin_sql::{Migration, MigrationKind};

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

/// Borra un archivo si existe (VACUUM INTO falla si el destino ya está creado).
#[tauri::command]
fn borrar_archivo(ruta: String) -> Result<(), String> {
    let p = std::path::Path::new(&ruta);
    if p.exists() {
        std::fs::remove_file(p).map_err(|e| e.to_string())?;
    }
    Ok(())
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

/// Verifica un respaldo sin tocar nada. Si falla, el frontend aborta antes de
/// cerrar la base, así la app sigue funcionando con los datos intactos.
#[tauri::command]
fn verificar_respaldo(origen: String) -> Result<(), String> {
    es_sqlite_valido(std::path::Path::new(&origen))
}

/// Reemplaza la base actual con un archivo de respaldo. Quita WAL/SHM viejos
/// para que SQLite reconstruya el estado desde el respaldo al reabrir.
/// Antes de reemplazar, guarda una copia de seguridad de la base actual.
#[tauri::command]
fn restaurar_db(app: tauri::AppHandle, origen: String) -> Result<(), String> {
    let origen_path = std::path::Path::new(&origen);
    es_sqlite_valido(origen_path)?;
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
    ];

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_http::init())
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations("sqlite:negocia.db", migrations)
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            borrar_archivo,
            verificar_respaldo,
            restaurar_db,
            reiniciar_app,
            ejecutar_transaccion,
            preparar_respaldo_auto,
            listar_respaldos_auto,
            abrir_carpeta_respaldos
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::{aplicar_transaccion, Sentencia};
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
}
