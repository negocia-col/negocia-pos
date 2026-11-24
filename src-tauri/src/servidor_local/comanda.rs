//! PRP-030 · Fase 5: el papel de la comanda armado en Rust, copia FIEL de
//! `armarComanda` (src/features/restaurante/lib/comanda.ts) para 'nueva' y
//! 'adicion' (el mesero no anula). La cocina recibe el mismo papel venga el
//! pedido de la caja o del celular. Casos cruzados en `casos_cruzados.json`.

use super::reglas::{colapsar_espacios_js, es_espacio_js, trim_js};
use unicode_normalization::UnicodeNormalization;

const MARCA_GRANDE: &str = "## ";
const MARCA_RESALTADO: &str = "!! ";
const RAYA: &str = "--";
/// Colombia no tiene horario de verano: siempre UTC−5.
const OFFSET_COLOMBIA_MS: i64 = 5 * 60 * 60 * 1000;

#[derive(Debug, Clone, Copy, PartialEq, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Tipo {
    Nueva,
    Adicion,
}

impl Tipo {
    pub fn como_texto(self) -> &'static str {
        match self {
            Tipo::Nueva => "nueva",
            Tipo::Adicion => "adicion",
        }
    }
}

#[derive(Debug, Clone, serde::Deserialize)]
pub struct Plato {
    pub cantidad: f64,
    pub nombre: String,
    pub detalle: Option<String>,
    pub nota: Option<String>,
}

/// `unRenglon`: NFC, sin saltos ni espacios repetidos.
fn un_renglon(t: &str) -> String {
    let nfc: String = t.nfc().collect();
    trim_js(&colapsar_espacios_js(&nfc)).to_string()
}

/// "12:41 · 23/11" en hora de Colombia (sin depender de la zona del PC).
pub fn hora_colombia(ms: i64) -> String {
    let co = chrono::DateTime::from_timestamp_millis(ms - OFFSET_COLOMBIA_MS).unwrap_or_default();
    co.format("%H:%M · %d/%m").to_string()
}

fn encabezado(tipo: Tipo, mesa: &str) -> String {
    let m = un_renglon(mesa).to_uppercase();
    match tipo {
        Tipo::Adicion => format!("ADICIÓN {m}"),
        Tipo::Nueva => m,
    }
}

/// `partesDetalle`: cada opción en su renglón y sin el precio extra.
fn partes_detalle(detalle: Option<&str>) -> Vec<String> {
    let Some(d) = detalle.filter(|d| !d.is_empty()) else { return Vec::new() };
    un_renglon(d)
        .split(" · ")
        .map(|p| quitar_precio_extra(p).to_string())
        .filter(|p| !p.is_empty())
        .collect()
}

/// `p.replace(/\s*\(\+\$[^)]*\)\s*$/, '').trim()`: el primer "(+$" desde el
/// que no hay otro ")" hasta el ")" final.
fn quitar_precio_extra(p: &str) -> &str {
    let sin_final = p.trim_end_matches(es_espacio_js);
    if let Some(cuerpo) = sin_final.strip_suffix(')') {
        if let Some((i, _)) = cuerpo.match_indices("(+$").find(|(i, _)| !cuerpo[*i..].contains(')')) {
            return trim_js(&p[..i]);
        }
    }
    trim_js(p)
}

/// JS imprime `2` y no `2.0`.
fn cantidad_js(n: f64) -> String {
    if n.fract() == 0.0 && n.abs() < 1e15 {
        format!("{}", n as i64)
    } else {
        format!("{n}")
    }
}

fn renglones_plato(p: &Plato) -> Vec<String> {
    let nota = p.nota.as_deref().filter(|n| !n.is_empty()).map(un_renglon).unwrap_or_default();
    let mut r = vec![format!("{MARCA_GRANDE}{} x {}", cantidad_js(p.cantidad), un_renglon(&p.nombre))];
    r.extend(partes_detalle(p.detalle.as_deref()).into_iter().map(|d| format!("  {d}")));
    if !nota.is_empty() {
        r.push(format!("{MARCA_RESALTADO}NOTA: {nota}"));
    }
    r
}

/// El papel completo, listo para `comandas.texto`.
pub fn armar(tipo: Tipo, mesa: &str, mesero: Option<&str>, ahora_ms: i64, platos: &[Plato]) -> String {
    let mut r = vec![
        format!("{MARCA_GRANDE}{}", encabezado(tipo, mesa)),
        format!("Mesero: {}", mesero.filter(|m| !m.is_empty()).map(un_renglon).unwrap_or_else(|| "—".into())),
        format!("Hora: {}", hora_colombia(ahora_ms)),
        RAYA.to_string(),
    ];
    for p in platos {
        r.extend(renglones_plato(p));
        r.push(RAYA.to_string());
    }
    r.join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Datos {
        tipo: Tipo,
        mesa: String,
        mesero: Option<String>,
        fecha_ms: i64,
        platos: Vec<Plato>,
    }

    #[derive(serde::Deserialize)]
    struct Caso {
        caso: String,
        datos: Datos,
        esperado: String,
    }

    #[derive(serde::Deserialize)]
    struct Casos {
        comandas: Vec<Caso>,
    }

    /// El papel del servidor es el MISMO que arma la caja (generado por TS).
    #[test]
    fn la_comanda_sale_identica_a_la_de_la_caja() {
        let casos: Casos = serde_json::from_str(include_str!("casos_cruzados.json")).unwrap();
        assert!(!casos.comandas.is_empty());
        for c in casos.comandas {
            let d = c.datos;
            let texto = armar(d.tipo, &d.mesa, d.mesero.as_deref(), d.fecha_ms, &d.platos);
            assert_eq!(texto, c.esperado, "{}", c.caso);
        }
    }

    #[test]
    fn quita_solo_el_precio_del_final() {
        assert_eq!(quitar_precio_extra("Res (+$ 2.000)"), "Res");
        assert_eq!(quitar_precio_extra("Res (+$ 2.000) "), "Res");
        assert_eq!(quitar_precio_extra("Pollo (asado)"), "Pollo (asado)");
        assert_eq!(quitar_precio_extra("A (+$ 1) y (b)"), "A (+$ 1) y (b)");
        assert_eq!(quitar_precio_extra("A (+$ 1 (+$ 2)"), "A", "como la regex: desde el primero");
        assert_eq!(cantidad_js(2.0), "2");
        assert_eq!(cantidad_js(1.5), "1.5");
    }
}
