//! PRP-030 · Fase 5: lo que el servidor de meseros LEE de la base (mesas,
//! carta de hoy, cuenta de una mesa, usuarios). Solo lectura: nada de ventas,
//! cobros, reportes ni totales del día.

use super::reglas::{Grupo, Opcion};
use super::Falla;
use sqlx::{Row, SqlitePool};

#[derive(serde::Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct MesaPlano {
    pub id: String,
    pub nombre: String,
    pub ocupada: bool,
    pub total: f64,
    pub platos: f64,
    pub sin_enviar: i64,
    pub minutos: i64,
    pub mesero: Option<String>,
}

#[derive(serde::Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PlatoCarta {
    pub id: String,
    pub nombre: String,
    pub precio: f64,
    pub categoria: Option<String>,
    pub texto_del_dia: Option<String>,
    pub agotado: bool,
    /// Solo las opciones que hay hoy.
    pub grupos: Vec<Grupo>,
}

#[derive(serde::Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ItemVista {
    pub id: String,
    pub nombre: String,
    pub cantidad: f64,
    pub precio_unit: f64,
    pub detalle: Option<String>,
    pub nota: Option<String>,
    pub estado: String,
}

#[derive(serde::Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CuentaVista {
    pub mesa_id: String,
    pub mesa: String,
    pub abierta: bool,
    pub mesero: Option<String>,
    pub minutos: i64,
    pub items: Vec<ItemVista>,
}

/// Lo que hace falta saber de un plato para agregarlo.
pub struct PlatoBase {
    pub precio: f64,
    pub nombre: String,
    pub texto_del_dia: Option<String>,
    pub en_carta_hoy: bool,
    pub agotado: bool,
}

pub fn ahora_ms() -> i64 {
    crate::impresion::cola::ahora_ms()
}

fn minutos_desde(abierto_at: Option<i64>) -> i64 {
    abierto_at.map(|a| ((ahora_ms() - a) / 60_000).max(0)).unwrap_or(0)
}

/// Usuarios activos (vendedor o admin) con su hash, para probar el PIN.
pub async fn usuarios_activos(pool: &SqlitePool) -> Result<Vec<(String, String, String)>, Falla> {
    sqlx::query_as(
        "SELECT id, nombre, pin_hash FROM users WHERE activo = 1 AND rol IN ('admin', 'vendedor') ORDER BY nombre, id",
    )
    .fetch_all(pool)
    .await
    .map_err(Falla::interna)
}

/// Nombre del usuario si sigue activo (un mesero desactivado pierde la sesión).
pub async fn nombre_si_activo(pool: &SqlitePool, id: &str) -> Result<Option<String>, Falla> {
    sqlx::query_scalar("SELECT nombre FROM users WHERE id = ? AND activo = 1 AND rol IN ('admin', 'vendedor')")
        .bind(id)
        .fetch_optional(pool)
        .await
        .map_err(Falla::interna)
}

/// El plano: mesas activas, y de las ocupadas su total (sin anulados), platos y minutos.
pub async fn plano(pool: &SqlitePool) -> Result<Vec<MesaPlano>, Falla> {
    let filas = sqlx::query(
        "SELECT m.id, m.nombre, p.id AS pedido_id, p.abierto_at, u.nombre AS mesero,
           (SELECT TOTAL(cantidad * precio_unit) FROM pedido_items WHERE pedido_id = p.id AND estado <> 'anulado') AS total,
           (SELECT TOTAL(cantidad) FROM pedido_items WHERE pedido_id = p.id AND estado <> 'anulado') AS platos,
           (SELECT COUNT(*) FROM pedido_items WHERE pedido_id = p.id AND estado = 'borrador') AS sin_enviar
         FROM mesas m
         LEFT JOIN pedidos p ON p.mesa_id = m.id AND p.estado = 'abierto'
         LEFT JOIN users u ON u.id = p.mesero_id
         WHERE m.activa = 1 ORDER BY m.orden, m.nombre",
    )
    .fetch_all(pool)
    .await
    .map_err(Falla::interna)?;
    Ok(filas
        .iter()
        .map(|f| MesaPlano {
            id: f.get("id"),
            nombre: f.get("nombre"),
            ocupada: f.get::<Option<String>, _>("pedido_id").is_some(),
            total: f.get::<Option<f64>, _>("total").unwrap_or(0.0),
            platos: f.get::<Option<f64>, _>("platos").unwrap_or(0.0),
            sin_enviar: f.get::<Option<i64>, _>("sin_enviar").unwrap_or(0),
            minutos: minutos_desde(f.get("abierto_at")),
            mesero: f.get("mesero"),
        })
        .collect())
}

/// Grupos de opciones de los platos dados, en el orden de la caja
/// (grupo: orden, nombre; opción: orden, nombre). `solo_hoy` quita lo apagado.
async fn grupos_de(pool: &SqlitePool, product_id: Option<&str>, solo_hoy: bool) -> Result<Vec<(String, Grupo)>, Falla> {
    let filas = sqlx::query(
        "SELECT g.product_id, g.id AS gid, g.nombre AS gnombre, g.obligatorio, g.max_escoger,
                o.id AS oid, o.nombre AS onombre, o.precio_extra, o.disponible_hoy
         FROM grupos_opciones g JOIN opciones o ON o.grupo_id = g.id
         WHERE (?1 IS NULL OR g.product_id = ?1) AND (?2 = 0 OR o.disponible_hoy = 1)
         ORDER BY g.orden, g.nombre, g.id, o.orden, o.nombre",
    )
    .bind(product_id)
    .bind(solo_hoy)
    .fetch_all(pool)
    .await
    .map_err(Falla::interna)?;
    let mut grupos: Vec<(String, Grupo)> = Vec::new();
    for f in &filas {
        let gid: String = f.get("gid");
        if grupos.last().map(|(_, g)| g.id != gid).unwrap_or(true) {
            grupos.push((
                f.get("product_id"),
                Grupo {
                    id: gid,
                    nombre: f.get("gnombre"),
                    obligatorio: f.get::<i64, _>("obligatorio") == 1,
                    max_escoger: f.get("max_escoger"),
                    opciones: Vec::new(),
                },
            ));
        }
        let opcion = Opcion {
            id: f.get("oid"),
            nombre: f.get("onombre"),
            precio_extra: f.get("precio_extra"),
            disponible_hoy: f.get::<i64, _>("disponible_hoy") == 1,
        };
        if let Some((_, g)) = grupos.last_mut() {
            g.opciones.push(opcion);
        }
    }
    Ok(grupos)
}

/// Grupos de un plato con TODAS sus opciones (lo apagado hoy incluido: así el
/// error dice "Hoy no hay …", igual que en la caja).
pub async fn grupos_del_plato(pool: &SqlitePool, product_id: &str) -> Result<Vec<Grupo>, Falla> {
    Ok(grupos_de(pool, Some(product_id), false).await?.into_iter().map(|(_, g)| g).collect())
}

/// La carta de hoy: productos activos y disponibles hoy, con lo que hay hoy de opciones.
/// Sin insumos de cocina (PRP-030 f6): el arroz no es un plato.
pub async fn carta(pool: &SqlitePool) -> Result<Vec<PlatoCarta>, Falla> {
    let filas = sqlx::query(
        "SELECT p.id, p.nombre, p.precio, c.nombre AS categoria, p.texto_del_dia,
                (p.maneja_stock = 1 AND p.stock <= 0) AS agotado
         FROM products p LEFT JOIN categories c ON c.id = p.categoria_id
         WHERE p.activo = 1 AND p.disponible_hoy = 1 AND p.es_insumo = 0
         ORDER BY c.nombre IS NULL, c.nombre, p.nombre",
    )
    .fetch_all(pool)
    .await
    .map_err(Falla::interna)?;
    let grupos = grupos_de(pool, None, true).await?;
    Ok(filas
        .iter()
        .map(|f| {
            let id: String = f.get("id");
            let suyos = grupos.iter().filter(|(p, _)| *p == id).map(|(_, g)| g.clone()).collect();
            PlatoCarta {
                nombre: f.get("nombre"),
                precio: f.get("precio"),
                categoria: f.get("categoria"),
                texto_del_dia: f.get("texto_del_dia"),
                agotado: f.get::<i64, _>("agotado") == 1,
                grupos: suyos,
                id,
            }
        })
        .collect())
}

/// El plato que se quiere agregar (None si no existe o es un insumo de cocina).
pub async fn plato_base(pool: &SqlitePool, product_id: &str) -> Result<Option<PlatoBase>, Falla> {
    let fila = sqlx::query(
        "SELECT nombre, precio, texto_del_dia, (activo = 1 AND disponible_hoy = 1) AS hoy,
                (maneja_stock = 1 AND stock <= 0) AS agotado
         FROM products WHERE id = ? AND es_insumo = 0",
    )
    .bind(product_id)
    .fetch_optional(pool)
    .await
    .map_err(Falla::interna)?;
    Ok(fila.map(|f| PlatoBase {
        nombre: f.get("nombre"),
        precio: f.get("precio"),
        texto_del_dia: f.get("texto_del_dia"),
        en_carta_hoy: f.get::<i64, _>("hoy") == 1,
        agotado: f.get::<i64, _>("agotado") == 1,
    }))
}

/// Mesa activa: (nombre). None si no existe o está desactivada.
pub async fn mesa_activa(pool: &SqlitePool, mesa_id: &str) -> Result<Option<String>, Falla> {
    sqlx::query_scalar("SELECT nombre FROM mesas WHERE id = ? AND activa = 1")
        .bind(mesa_id)
        .fetch_optional(pool)
        .await
        .map_err(Falla::interna)
}

/// La cuenta abierta de la mesa: (pedido_id, mesero, abierto_at).
pub async fn pedido_abierto(pool: &SqlitePool, mesa_id: &str) -> Result<Option<(String, Option<String>, i64)>, Falla> {
    sqlx::query_as(
        "SELECT p.id, u.nombre, p.abierto_at FROM pedidos p LEFT JOIN users u ON u.id = p.mesero_id
         WHERE p.mesa_id = ? AND p.estado = 'abierto'",
    )
    .bind(mesa_id)
    .fetch_optional(pool)
    .await
    .map_err(Falla::interna)
}

/// Platos de una cuenta en el orden en que se pidieron (anulados incluidos).
pub async fn items_de(pool: &SqlitePool, pedido_id: &str) -> Result<Vec<ItemVista>, Falla> {
    let filas = sqlx::query(
        "SELECT i.id, COALESCE(p.nombre, 'Producto') AS nombre, i.cantidad, i.precio_unit, i.detalle, i.nota, i.estado
         FROM pedido_items i LEFT JOIN products p ON p.id = i.product_id
         WHERE i.pedido_id = ? ORDER BY i.created_at, i.rowid",
    )
    .bind(pedido_id)
    .fetch_all(pool)
    .await
    .map_err(Falla::interna)?;
    Ok(filas
        .iter()
        .map(|f| ItemVista {
            id: f.get("id"),
            nombre: f.get("nombre"),
            cantidad: f.get("cantidad"),
            precio_unit: f.get("precio_unit"),
            detalle: f.get("detalle"),
            nota: f.get("nota"),
            estado: f.get("estado"),
        })
        .collect())
}

/// La cuenta de una mesa (vacía si está libre). None si la mesa no existe.
pub async fn cuenta(pool: &SqlitePool, mesa_id: &str) -> Result<Option<CuentaVista>, Falla> {
    let Some(mesa) = mesa_activa(pool, mesa_id).await? else { return Ok(None) };
    let abierto = pedido_abierto(pool, mesa_id).await?;
    let items = match &abierto {
        Some((pid, _, _)) => items_de(pool, pid).await?,
        None => Vec::new(),
    };
    Ok(Some(CuentaVista {
        mesa_id: mesa_id.to_string(),
        mesa,
        abierta: abierto.is_some(),
        mesero: abierto.as_ref().and_then(|(_, m, _)| m.clone()),
        minutos: minutos_desde(abierto.as_ref().map(|(_, _, a)| *a)),
        items,
    }))
}
