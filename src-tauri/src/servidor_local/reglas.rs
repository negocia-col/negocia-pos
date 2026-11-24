//! PRP-030 · Fase 5: las reglas de la caja, repetidas en Rust para el servidor
//! de meseros. Son copia FIEL de src/features/restaurante/lib/opciones.ts
//! (`errorDeSeleccion`, `armarDetalle`, `armarLinea`) y de lib/mesas.ts
//! (`validarCantidad`, `limpiarNota`): el precio y el `detalle` que guarda el
//! servidor deben salir IDÉNTICOS a los de la caja. `casos_cruzados.json` tiene
//! los casos; la prueba de TS y la de Rust los comparan con lo que genera TS.
//!
//! El celular NUNCA manda precios: solo qué plato y qué opciones (por id).

use std::collections::HashMap;

pub const MAX_DETALLE: usize = 300;
pub const MAX_NOTA: usize = 120;
pub const MAX_CANTIDAD: i64 = 99;

#[derive(Debug, Clone, PartialEq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Opcion {
    pub id: String,
    pub nombre: String,
    pub precio_extra: f64,
    pub disponible_hoy: bool,
}

#[derive(Debug, Clone, PartialEq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Grupo {
    pub id: String,
    pub nombre: String,
    pub obligatorio: bool,
    pub max_escoger: i64,
    pub opciones: Vec<Opcion>,
}

/// Lo escogido: id del grupo → ids de las opciones (como `Seleccion` en TS).
pub type Seleccion = HashMap<String, Vec<String>>;

/// Línea lista para la cuenta: precio unitario con extras y texto del detalle.
#[derive(Debug, PartialEq)]
pub struct Linea {
    pub precio_unit: f64,
    pub detalle: Option<String>,
}

/// Espacio en blanco según JavaScript (`trim()` y `\s`): no es igual al de
/// Rust (JS cuenta U+FEFF y no cuenta U+0085).
pub fn es_espacio_js(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n' | '\u{0B}' | '\u{0C}' | '\r' | ' ' | '\u{A0}' | '\u{1680}' | '\u{2000}'..='\u{200A}'
            | '\u{2028}' | '\u{2029}' | '\u{202F}' | '\u{205F}' | '\u{3000}' | '\u{FEFF}'
    )
}

/// `texto.trim()` de JavaScript.
pub fn trim_js(t: &str) -> &str {
    t.trim_matches(es_espacio_js)
}

/// `texto.replace(/\s+/g, ' ')` de JavaScript.
pub fn colapsar_espacios_js(t: &str) -> String {
    let mut out = String::with_capacity(t.len());
    let mut en_espacio = false;
    for c in t.chars() {
        if es_espacio_js(c) {
            if !en_espacio {
                out.push(' ');
            }
            en_espacio = true;
        } else {
            out.push(c);
            en_espacio = false;
        }
    }
    out
}

/// `texto.slice(0, n)` de JavaScript: cuenta en unidades UTF-16, no en bytes.
pub fn cortar_utf16(t: &str, n: usize) -> String {
    let mut usadas = 0;
    let mut out = String::new();
    for c in t.chars() {
        usadas += c.len_utf16();
        if usadas > n {
            break;
        }
        out.push(c);
    }
    out
}

/// `formatoCOP` de la caja: "$ 2.000" (redondeado a pesos, punto de miles).
pub fn formato_cop(valor: f64) -> String {
    let n = valor.round() as i64;
    let digitos = n.unsigned_abs().to_string();
    let mut con_puntos = String::new();
    for (i, d) in digitos.chars().enumerate() {
        if i > 0 && (digitos.len() - i).is_multiple_of(3) {
            con_puntos.push('.');
        }
        con_puntos.push(d);
    }
    format!("$ {}{}", if n < 0 { "-" } else { "" }, con_puntos)
}

/// "Res (+$ 2.000)" o "Fríjol".
fn etiqueta_opcion(o: &Opcion) -> String {
    if o.precio_extra > 0.0 {
        format!("{} (+{})", o.nombre, formato_cop(o.precio_extra))
    } else {
        o.nombre.clone()
    }
}

/// Problemas de un grupo (opciones ajenas, sin hoy, repetidas, tope, obligatorio).
fn error_de_grupo(g: &Grupo, escogidas: &[String]) -> Option<String> {
    for id in escogidas {
        match g.opciones.iter().find(|o| &o.id == id) {
            None => return Some(format!("Esa opción no es de \"{}\".", g.nombre)),
            Some(o) if !o.disponible_hoy => return Some(format!("Hoy no hay \"{}\".", o.nombre)),
            Some(_) => {}
        }
    }
    let unicas: std::collections::HashSet<&String> = escogidas.iter().collect();
    if unicas.len() != escogidas.len() {
        return Some(format!("En \"{}\" se repitió una opción.", g.nombre));
    }
    if escogidas.len() as i64 > g.max_escoger {
        return Some(format!("En \"{}\" se escogen máximo {}.", g.nombre, g.max_escoger));
    }
    if g.obligatorio && escogidas.is_empty() {
        let hay_hoy = g.opciones.iter().any(|o| o.disponible_hoy);
        return Some(if hay_hoy {
            format!("Falta escoger \"{}\".", g.nombre)
        } else {
            format!("Hoy no hay opciones de \"{}\".", g.nombre)
        });
    }
    None
}

/// `errorDeSeleccion`: primer problema de lo escogido, o None si está bien.
pub fn error_de_seleccion(grupos: &[Grupo], sel: &Seleccion) -> Option<String> {
    let vacio = Vec::new();
    for g in grupos {
        if let Some(e) = error_de_grupo(g, sel.get(&g.id).unwrap_or(&vacio)) {
            return Some(e);
        }
    }
    let de_otro = sel.iter().any(|(id, ops)| !ops.is_empty() && !grupos.iter().any(|g| &g.id == id));
    de_otro.then(|| "Se escogió una opción de otro plato.".to_string())
}

/// `armarDetalle`: texto del día + opciones, unidos con " · ", máximo 300.
pub fn armar_detalle(texto_del_dia: Option<&str>, escogidas: &[&Opcion]) -> Option<String> {
    let mut partes: Vec<String> = Vec::new();
    partes.push(texto_del_dia.map(trim_js).unwrap_or("").to_string());
    partes.extend(escogidas.iter().map(|o| etiqueta_opcion(o)));
    let partes: Vec<String> = partes.into_iter().filter(|p| !p.is_empty()).collect();
    if partes.is_empty() {
        None
    } else {
        Some(cortar_utf16(&partes.join(" · "), MAX_DETALLE))
    }
}

/// `armarLinea`: precio (base + extras) y detalle; Err con el mensaje de la caja.
pub fn armar_linea(
    precio: f64,
    texto_del_dia: Option<&str>,
    grupos: &[Grupo],
    sel: &Seleccion,
) -> Result<Linea, String> {
    if let Some(e) = error_de_seleccion(grupos, sel) {
        return Err(e);
    }
    // En el orden del plato (grupo y opción), no en el orden en que se tocaron.
    let escogidas: Vec<&Opcion> = grupos
        .iter()
        .flat_map(|g| {
            let ids = sel.get(&g.id);
            g.opciones.iter().filter(move |o| ids.map(|v| v.contains(&o.id)).unwrap_or(false))
        })
        .collect();
    let extra: f64 = escogidas.iter().map(|o| o.precio_extra).sum();
    Ok(Linea { precio_unit: precio + extra, detalle: armar_detalle(texto_del_dia, &escogidas) })
}

/// Lo que manda el celular (ids sueltos) → selección por grupo. Un id que no es
/// de ningún grupo del plato queda aparte y `error_de_seleccion` lo rechaza.
pub fn agrupar_seleccion(grupos: &[Grupo], ids: &[String]) -> Seleccion {
    let mut sel = Seleccion::new();
    for id in ids {
        let grupo = grupos
            .iter()
            .find(|g| g.opciones.iter().any(|o| &o.id == id))
            .map(|g| g.id.clone())
            .unwrap_or_else(|| "(otro plato)".to_string());
        sel.entry(grupo).or_default().push(id.clone());
    }
    sel
}

/// `validarCantidad`: entero de 1 a 99.
pub fn validar_cantidad(n: i64) -> Result<i64, String> {
    if (1..=MAX_CANTIDAD).contains(&n) {
        Ok(n)
    } else {
        Err(format!("La cantidad debe ser un número entero de 1 a {MAX_CANTIDAD}."))
    }
}

/// `limpiarNota`: recortada y sin espacios repetidos; vacía = None.
pub fn limpiar_nota(nota: Option<&str>) -> Option<String> {
    let t = colapsar_espacios_js(trim_js(nota?));
    if t.is_empty() {
        None
    } else {
        Some(cortar_utf16(&t, MAX_NOTA))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Plato {
        precio: f64,
        #[serde(default)]
        texto_del_dia: Option<String>,
    }

    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Esperado {
        precio_unit: Option<f64>,
        #[serde(default)]
        detalle: Option<String>,
        error: Option<String>,
    }

    #[derive(serde::Deserialize)]
    struct CasoLinea {
        caso: String,
        plato: Plato,
        grupos: Vec<Grupo>,
        sel: Seleccion,
        esperado: Esperado,
    }

    #[derive(serde::Deserialize)]
    struct Casos {
        lineas: Vec<CasoLinea>,
    }

    /// Los mismos casos que verifica TS (carta-opciones / mesero-cruzado.test.ts):
    /// precio y detalle IDÉNTICOS, errores con las mismas palabras.
    #[test]
    fn armar_linea_da_identico_a_la_caja() {
        let casos: Casos = serde_json::from_str(include_str!("casos_cruzados.json")).unwrap();
        assert!(casos.lineas.len() >= 10);
        for c in casos.lineas {
            let r = armar_linea(c.plato.precio, c.plato.texto_del_dia.as_deref(), &c.grupos, &c.sel);
            match (&c.esperado.error, r) {
                (Some(e), Err(obtenido)) => assert_eq!(&obtenido, e, "{}", c.caso),
                (None, Ok(l)) => {
                    assert_eq!(Some(l.precio_unit), c.esperado.precio_unit, "{}", c.caso);
                    assert_eq!(l.detalle, c.esperado.detalle, "{}", c.caso);
                }
                (e, r) => panic!("{}: esperaba {e:?}, salió {r:?}", c.caso),
            }
        }
    }

    #[test]
    fn ids_sueltos_se_agrupan_y_lo_ajeno_se_rechaza() {
        let casos: Casos = serde_json::from_str(include_str!("casos_cruzados.json")).unwrap();
        let alm = &casos.lineas[0].grupos;
        let ids: Vec<String> = ["o-res", "o-ajiaco", "o-frijol"].iter().map(|s| s.to_string()).collect();
        let l = armar_linea(14000.0, Some("Sopa de hoy: ajiaco"), alm, &agrupar_seleccion(alm, &ids)).unwrap();
        assert_eq!(l.precio_unit, 16000.0);
        assert_eq!(l.detalle.as_deref(), Some("Sopa de hoy: ajiaco · Ajiaco · Fríjol · Res (+$ 2.000)"));
        let mut ajeno = ids.clone();
        ajeno.push("o-de-otro-plato".into());
        let e = armar_linea(14000.0, None, alm, &agrupar_seleccion(alm, &ajeno)).unwrap_err();
        assert_eq!(e, "Se escogió una opción de otro plato.");
    }

    #[test]
    fn utilidades_como_javascript() {
        assert_eq!(formato_cop(2000.0), "$ 2.000");
        assert_eq!(formato_cop(999.0), "$ 999");
        assert_eq!(formato_cop(1_250_000.4), "$ 1.250.000");
        assert_eq!(cortar_utf16("añ😀b", 3), "añ", "el emoji ocupa 2 unidades");
        assert_eq!(limpiar_nota(Some("  sin \t\n cebolla \u{FEFF}")).as_deref(), Some("sin cebolla"));
        assert_eq!(limpiar_nota(Some("   ")), None);
        assert_eq!(limpiar_nota(Some(&"á".repeat(200))).map(|n| n.chars().count()), Some(MAX_NOTA));
        assert!(validar_cantidad(0).is_err() && validar_cantidad(100).is_err() && validar_cantidad(99).is_ok());
    }
}
