//! PRP-030 · Fase 5: lo que el mesero ESCRIBE (agregar plato, cambiar o quitar
//! un borrador, enviar a cocina). Las sentencias son copia LITERAL de
//! src/features/restaurante/services/pedidos-sql.ts (la fuente única): mismas
//! guardias dentro del SQL, mismo orden, en UNA transacción. Una prueba
//! comprueba que cada sentencia de aquí está tal cual en ese archivo.
//! No existe aquí nada de cobrar, anular enviados, ventas ni reportes.

use super::comanda::{self, Tipo};
use super::datos::{self, ahora_ms};
use super::reglas::{agrupar_seleccion, armar_linea, cortar_utf16, limpiar_nota, trim_js, validar_cantidad, MAX_DETALLE};
use super::Falla;
use sqlx::SqlitePool;

/// 1a. Abre la cuenta de la mesa si no tiene una abierta (si ya la tiene, no hace nada).
pub const SQL_ABRIR_CUENTA: &str = "INSERT INTO pedidos (id, mesa_id, mesero_id, estado, abierto_at)
     SELECT ?, id, ?, 'abierto', ? FROM mesas WHERE id = ? AND activa = 1
     ON CONFLICT (mesa_id) WHERE estado = 'abierto' DO NOTHING";
/// 1b. Agrega un plato en 'borrador' a la cuenta abierta de la mesa.
pub const SQL_AGREGAR_ITEM: &str = "INSERT INTO pedido_items (id, pedido_id, product_id, cantidad, precio_unit, detalle, nota, estado, created_at)
     VALUES (?, (SELECT id FROM pedidos WHERE mesa_id = ? AND estado = 'abierto'), ?, ?, ?, ?, ?, 'borrador', ?)";
/// 2. Borradores: se cambian y se quitan libres (lo enviado, no).
pub const SQL_CANTIDAD: &str = "UPDATE pedido_items SET cantidad = ? WHERE id = ? AND estado = 'borrador'";
pub const SQL_NOTA: &str = "UPDATE pedido_items SET nota = ? WHERE id = ? AND estado = 'borrador'";
pub const SQL_QUITAR: &str = "DELETE FROM pedido_items WHERE id = ? AND estado = 'borrador'";
/// 3a. La comanda, solo si la cuenta sigue abierta y el tipo nueva/adición sigue siendo cierto.
pub const SQL_COMANDA: &str = "INSERT INTO comandas (id, pedido_id, tipo, texto, created_at)
     SELECT ?, id, ?, ?, ? FROM pedidos WHERE id = ? AND estado = 'abierto'
       AND EXISTS (SELECT 1 FROM pedido_items WHERE pedido_id = ? AND estado <> 'borrador') = ?";
/// 3b. Cada plato leído pasa a enviado solo si sigue igual (cantidad y nota).
pub const SQL_ENVIAR_PLATO: &str = "UPDATE pedido_items SET estado = 'enviado', enviado_at = ?, comanda_id = ?
       WHERE id = ? AND pedido_id = ? AND estado = 'borrador' AND cantidad = ? AND nota IS ?";
/// 3c. El texto solo queda si salieron exactamente N platos (si no, NULL → rollback).
pub const SQL_VERIFICAR: &str = "UPDATE comandas SET texto = (SELECT ? WHERE (SELECT COUNT(*) FROM pedido_items WHERE comanda_id = ?) = ?)
     WHERE id = ?";

const CUENTA_CAMBIO: &str = "La cuenta cambió mientras se enviaba a cocina. Revisa los platos y vuelve a enviar.";

/// Lo que manda el celular para agregar un plato. Sin precios.
pub struct NuevoPlato {
    /// Id que propone el celular: si reintenta con el mismo (mala señal), no se repite.
    pub id: Option<String>,
    pub mesa_id: String,
    pub product_id: String,
    pub cantidad: i64,
    pub opciones: Vec<String>,
    pub nota: Option<String>,
}

/// UUID v4 como `newId()` de la caja.
pub fn id_nuevo() -> String {
    let mut b = [0u8; 16];
    getrandom::getrandom(&mut b).expect("el sistema no dio números aleatorios");
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    let h: String = b.iter().map(|x| format!("{x:02x}")).collect();
    format!("{}-{}-{}-{}-{}", &h[0..8], &h[8..12], &h[12..16], &h[16..20], &h[20..32])
}

/// `limpiarDetalle`: recortado; vacío = None.
fn limpiar_detalle(d: Option<String>) -> Option<String> {
    let t = trim_js(d.as_deref()?);
    (!t.is_empty()).then(|| cortar_utf16(t, MAX_DETALLE))
}

/// Precio y detalle calculados AQUÍ con la carta de la base (el celular no manda precios).
async fn linea_del_plato(pool: &SqlitePool, p: &NuevoPlato) -> Result<(f64, Option<String>), Falla> {
    let plato = datos::plato_base(pool, &p.product_id)
        .await?
        .ok_or_else(|| Falla::no_existe("Ese plato ya no está en la carta."))?;
    if !plato.en_carta_hoy {
        return Err(Falla::conflicto(format!("Hoy no hay \"{}\" (está apagado en la Carta de hoy).", plato.nombre)));
    }
    if plato.agotado {
        return Err(Falla::conflicto(format!("\"{}\" no tiene stock disponible.", plato.nombre)));
    }
    let grupos = datos::grupos_del_plato(pool, &p.product_id).await?;
    let sel = agrupar_seleccion(&grupos, &p.opciones);
    let linea = armar_linea(plato.precio, plato.texto_del_dia.as_deref(), &grupos, &sel).map_err(Falla::pedido)?;
    Ok((linea.precio_unit, limpiar_detalle(linea.detalle)))
}

/// 1. Agrega un plato en borrador; abre la cuenta (con este mesero) si la mesa estaba libre.
pub async fn agregar(pool: &SqlitePool, mesero_id: &str, p: &NuevoPlato) -> Result<String, Falla> {
    let cantidad = validar_cantidad(p.cantidad).map_err(Falla::pedido)?;
    if datos::mesa_activa(pool, &p.mesa_id).await?.is_none() {
        return Err(Falla::no_existe("Esa mesa ya no existe. Vuelve al plano de mesas."));
    }
    let (precio_unit, detalle) = linea_del_plato(pool, p).await?;
    let nota = limpiar_nota(p.nota.as_deref());
    let (id, ahora) = (p.id.clone().unwrap_or_else(id_nuevo), ahora_ms());
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await.map_err(Falla::interna)?;
    sqlx::query(SQL_ABRIR_CUENTA)
        .bind(id_nuevo())
        .bind(mesero_id)
        .bind(ahora)
        .bind(&p.mesa_id)
        .execute(&mut *tx)
        .await
        .map_err(Falla::interna)?;
    let agregado = sqlx::query(SQL_AGREGAR_ITEM)
        .bind(&id)
        .bind(&p.mesa_id)
        .bind(&p.product_id)
        .bind(cantidad)
        .bind(precio_unit)
        .bind(detalle)
        .bind(nota)
        .bind(ahora)
        .execute(&mut *tx)
        .await;
    match agregado {
        Ok(_) => tx.commit().await.map_err(Falla::interna)?,
        // Ese id ya entró (el celular reintentó tras perder la respuesta): no se repite.
        Err(e) if codigo(&e).as_deref() == Some("1555") => return Ok(id),
        Err(_) => return Err(Falla::conflicto("No se pudo abrir la cuenta de esa mesa. Vuelve al plano de mesas.")),
    }
    Ok(id)
}

/// Corre una sentencia de borrador; si no tocó nada, el plato ya no es borrador.
async fn en_borrador<'q>(
    pool: &SqlitePool,
    q: sqlx::query::Query<'q, sqlx::Sqlite, sqlx::sqlite::SqliteArguments<'q>>,
) -> Result<(), Falla> {
    let r = q.execute(pool).await.map_err(Falla::interna)?;
    if r.rows_affected() == 0 {
        return Err(Falla::conflicto("Ese plato ya se envió a cocina o ya no está en la cuenta."));
    }
    Ok(())
}

pub async fn cambiar_cantidad(pool: &SqlitePool, item_id: &str, cantidad: i64) -> Result<(), Falla> {
    let n = validar_cantidad(cantidad).map_err(Falla::pedido)?;
    en_borrador(pool, sqlx::query(SQL_CANTIDAD).bind(n).bind(item_id)).await
}

pub async fn cambiar_nota(pool: &SqlitePool, item_id: &str, nota: Option<&str>) -> Result<(), Falla> {
    en_borrador(pool, sqlx::query(SQL_NOTA).bind(limpiar_nota(nota)).bind(item_id)).await
}

pub async fn quitar(pool: &SqlitePool, item_id: &str) -> Result<(), Falla> {
    en_borrador(pool, sqlx::query(SQL_QUITAR).bind(item_id)).await
}

/// Un borrador tal como se leyó para armar la comanda.
struct Leido {
    id: String,
    cantidad: f64,
    nota: Option<String>,
}

/// 3a–3c en UNA transacción. Err si alguna guardia no se cumplió.
async fn guardar_envio(pool: &SqlitePool, pedido: &str, comanda: &str, tipo: Tipo, texto: &str, platos: &[Leido]) -> Result<(), sqlx::Error> {
    let ahora = ahora_ms();
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    sqlx::query(SQL_COMANDA)
        .bind(comanda)
        .bind(tipo.como_texto())
        .bind(texto)
        .bind(ahora)
        .bind(pedido)
        .bind(pedido)
        .bind(i64::from(tipo == Tipo::Adicion))
        .execute(&mut *tx)
        .await?;
    for p in platos {
        sqlx::query(SQL_ENVIAR_PLATO)
            .bind(ahora)
            .bind(comanda)
            .bind(&p.id)
            .bind(pedido)
            .bind(p.cantidad)
            .bind(&p.nota)
            .execute(&mut *tx)
            .await?;
    }
    let n = platos.len() as i64;
    sqlx::query(SQL_VERIFICAR).bind(texto).bind(comanda).bind(n).bind(comanda).execute(&mut *tx).await?;
    tx.commit().await
}

/// Las guardias del envío se notan como llave foránea (787) o NOT NULL (1299)
/// fallidos; cualquier otro error (base ocupada…) es otra cosa.
fn choco_una_guardia(e: &sqlx::Error) -> bool {
    matches!(codigo(e).as_deref(), Some("787") | Some("1299"))
}

/// Código extendido de SQLite del error (787 llave foránea, 1299 NOT NULL, 1555 llave primaria).
fn codigo(e: &sqlx::Error) -> Option<String> {
    e.as_database_error().and_then(|d| d.code()).map(|c| c.into_owned())
}

/// Paso 3 de pedidos-sql.ts: envía a cocina lo que la mesa tiene sin enviar y encola UNA comanda solo
/// con eso (nueva o adición). Devuelve cuántos platos salieron: cero si no
/// había nada nuevo (un segundo toque o un reintento no saca otro papel).
pub async fn enviar(pool: &SqlitePool, mesa_id: &str) -> Result<usize, Falla> {
    enviar_con(pool, mesa_id, || async {}).await
}

/// `enviar` con un paso entre la lectura y la transacción (las pruebas meten
/// ahí un cambio "de la caja" para ver que las guardias lo atajan).
pub async fn enviar_con<F, Fut>(pool: &SqlitePool, mesa_id: &str, entre: F) -> Result<usize, Falla>
where
    F: FnOnce() -> Fut,
    Fut: std::future::Future<Output = ()>,
{
    let mesa = datos::mesa_activa(pool, mesa_id)
        .await?
        .ok_or_else(|| Falla::no_existe("Esa mesa ya no existe. Vuelve al plano de mesas."))?;
    let Some((pedido, mesero, _)) = datos::pedido_abierto(pool, mesa_id).await? else { return Ok(0) };
    let items = datos::items_de(pool, &pedido).await?;
    let nuevos: Vec<_> = items.iter().filter(|i| i.estado == "borrador").collect();
    if nuevos.is_empty() {
        return Ok(0);
    }
    let tipo = if items.iter().any(|i| i.estado != "borrador") { Tipo::Adicion } else { Tipo::Nueva };
    let platos: Vec<comanda::Plato> = nuevos
        .iter()
        .map(|i| comanda::Plato { cantidad: i.cantidad, nombre: i.nombre.clone(), detalle: i.detalle.clone(), nota: i.nota.clone() })
        .collect();
    let texto = comanda::armar(tipo, &mesa, mesero.as_deref(), ahora_ms(), &platos);
    let leidos: Vec<Leido> = nuevos.iter().map(|i| Leido { id: i.id.clone(), cantidad: i.cantidad, nota: i.nota.clone() }).collect();
    let comanda_id = id_nuevo();
    entre().await;
    guardar_envio(pool, &pedido, &comanda_id, tipo, &texto, &leidos)
        .await
        .map_err(|e| if choco_una_guardia(&e) { Falla::conflicto(CUENTA_CAMBIO) } else { Falla::interna(e) })?;
    Ok(leidos.len())
}
