//! PRP-030 · Fase 4: de texto de comanda a bytes ESC/POS, y envío por la red.
//!
//! El texto llega ya armado desde la caja (src/features/restaurante/lib/comanda.ts)
//! con una marca por renglón: "## " grande, "!! " resaltado, "--" raya, y lo demás
//! en letra normal. Aquí se corta por palabras según el ancho del papel y se
//! convierte a la tabla de caracteres CP850 de la impresora (las tildes, la ñ, ¿, ¡
//! y ½ están en el mismo sitio que en CP858; se usa CP850 porque la traen todas
//! las impresoras chinas compatibles con Epson, y CP858 no siempre).

use std::net::SocketAddrV4;
use std::time::Duration;
use tokio::io::AsyncWriteExt;
use tokio::net::TcpStream;

const ESC: u8 = 0x1B;
const GS: u8 = 0x1D;
const LF: u8 = b'\n';
/// `ESC t 2` = tabla PC850 (Multilingual Latin I) en Epson y compatibles.
const TABLA_CP850: u8 = 2;
const CONEXION: Duration = Duration::from_secs(3);
const ESCRITURA: Duration = Duration::from_secs(5);

/// Letras por renglón en letra normal: 48 en papel de 80 mm, 32 en 58 mm.
pub fn columnas(ancho_mm: i64) -> usize {
    if ancho_mm == 58 {
        32
    } else {
        48
    }
}

/// Un carácter que no es ASCII, en CP850. Lo que la tabla no tiene se acerca
/// ("—" → "-") o sale como "?" para que nunca se imprima basura.
fn caracter_cp850(c: char) -> &'static [u8] {
    match c {
        'á' => &[0xA0],
        'é' => &[0x82],
        'í' => &[0xA1],
        'ó' => &[0xA2],
        'ú' => &[0xA3],
        'Á' => &[0xB5],
        'É' => &[0x90],
        'Í' => &[0xD6],
        'Ó' => &[0xE0],
        'Ú' => &[0xE9],
        'ñ' => &[0xA4],
        'Ñ' => &[0xA5],
        'ü' => &[0x81],
        'Ü' => &[0x9A],
        '¿' => &[0xA8],
        '¡' => &[0xAD],
        '½' => &[0xAB],
        '¼' => &[0xAC],
        '°' | 'º' => &[0xF8],
        '·' => &[0xFA],
        'ç' => &[0x87],
        'à' => &[0x85],
        'è' => &[0x8A],
        '—' | '–' => b"-",
        '“' | '”' => b"\"",
        '‘' | '’' => b"'",
        '…' => b"...",
        '€' => b"EUR",
        _ => b"?",
    }
}

/// Texto UTF-8 → bytes CP850. Las tildes sueltas (forma NFD) se descartan.
pub fn a_cp850(texto: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(texto.len());
    for c in texto.chars() {
        match c {
            '\u{0300}'..='\u{036F}' => {}
            c if c.is_ascii_control() => out.push(b' '),
            c if c.is_ascii() => out.push(c as u8),
            c => out.extend_from_slice(caracter_cp850(c)),
        }
    }
    out
}

/// Corta un renglón (ya en bytes) por palabras para que quepa en `ancho`
/// letras; respeta la sangría del comienzo y parte las palabras más largas
/// que el renglón.
pub fn envolver(linea: &[u8], ancho: usize) -> Vec<Vec<u8>> {
    let sangria = linea.iter().take_while(|b| **b == b' ').count().min(ancho / 2);
    let util = (ancho - sangria).max(1);
    let mut renglones: Vec<Vec<u8>> = Vec::new();
    let mut actual: Vec<u8> = Vec::new();
    for palabra in linea.split(|b| *b == b' ').filter(|p| !p.is_empty()) {
        let mut resto = palabra;
        while !resto.is_empty() {
            let espacio = usize::from(!actual.is_empty());
            if actual.len() + espacio + resto.len() <= util {
                if espacio == 1 {
                    actual.push(b' ');
                }
                actual.extend_from_slice(resto);
                resto = &[];
            } else if !actual.is_empty() {
                renglones.push(std::mem::take(&mut actual));
            } else {
                renglones.push(resto[..util].to_vec());
                resto = &resto[util..];
            }
        }
    }
    if !actual.is_empty() || renglones.is_empty() {
        renglones.push(actual);
    }
    let pre = vec![b' '; sangria];
    renglones.into_iter().map(|r| [pre.as_slice(), &r].concat()).collect()
}

enum Estilo {
    Grande,
    Resaltado,
    Raya,
    Normal,
}

fn estilo_de(linea: &str) -> (Estilo, &str) {
    if let Some(r) = linea.strip_prefix("## ") {
        (Estilo::Grande, r)
    } else if let Some(r) = linea.strip_prefix("!! ") {
        (Estilo::Resaltado, r)
    } else if linea == "--" {
        (Estilo::Raya, "")
    } else {
        (Estilo::Normal, linea)
    }
}

/// Un renglón con su estilo: grande = doble alto y ancho (la mitad de letras),
/// resaltado = doble alto, negrita e invertido (blanco sobre negro).
fn renglon(b: &mut Vec<u8>, estilo: Estilo, texto: &str, cols: usize) {
    let (inicio, fin, ancho): (&[u8], &[u8], usize) = match estilo {
        Estilo::Raya => {
            b.extend(std::iter::repeat(b'-').take(cols));
            b.push(LF);
            return;
        }
        Estilo::Grande => (&[GS, b'!', 0x11, ESC, b'E', 1], &[GS, b'!', 0, ESC, b'E', 0], cols / 2),
        Estilo::Resaltado => (
            &[GS, b'!', 0x01, ESC, b'E', 1, GS, b'B', 1],
            &[GS, b'B', 0, ESC, b'E', 0, GS, b'!', 0],
            cols,
        ),
        Estilo::Normal => (&[], &[], cols),
    };
    b.extend_from_slice(inicio);
    for r in envolver(&a_cp850(texto), ancho) {
        b.extend_from_slice(&r);
        b.push(LF);
    }
    b.extend_from_slice(fin);
}

/// El papel completo: reinicio, tabla CP850, los renglones, avance y corte.
pub fn ticket(texto: &str, ancho_mm: i64, es_copia: bool) -> Vec<u8> {
    let cols = columnas(ancho_mm);
    let mut b = vec![ESC, b'@', ESC, b't', TABLA_CP850];
    if es_copia {
        renglon(&mut b, Estilo::Resaltado, "** REIMPRESIÓN **", cols);
    }
    for linea in texto.lines() {
        let (estilo, resto) = estilo_de(linea);
        renglon(&mut b, estilo, resto, cols);
    }
    // ESC d 4 = avanzar 4 renglones (que el corte no se coma lo último); GS V 1 = corte parcial.
    b.extend_from_slice(&[ESC, b'd', 4, GS, b'V', 1]);
    b
}

/// Manda los bytes a la impresora de red (TCP, normalmente puerto 9100).
/// Conexión con tope de 3 s y escritura con tope de 5 s; errores en palabras.
pub async fn enviar(destino: SocketAddrV4, bytes: &[u8]) -> Result<(), String> {
    let no_responde = || {
        format!("No responde la impresora en {destino} — revisa que esté prendida y en la misma red")
    };
    let mut s = tokio::time::timeout(CONEXION, TcpStream::connect(destino))
        .await
        .map_err(|_| no_responde())?
        .map_err(|_| no_responde())?;
    let escribir = async {
        s.write_all(bytes).await?;
        s.flush().await?;
        s.shutdown().await
    };
    tokio::time::timeout(ESCRITURA, escribir)
        .await
        .map_err(|_| format!("La impresora en {destino} no recibió la comanda a tiempo — revisa el papel y la tapa"))?
        .map_err(|e| format!("La impresora en {destino} cortó la conexión mientras imprimía ({e})"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tildes_y_enie_en_cp850() {
        assert_eq!(a_cp850("áéíóú"), vec![0xA0, 0x82, 0xA1, 0xA2, 0xA3]);
        assert_eq!(a_cp850("ñÑü¿¡½"), vec![0xA4, 0xA5, 0x81, 0xA8, 0xAD, 0xAB]);
        assert_eq!(a_cp850("$ 2.000 — ok"), b"$ 2.000 - ok".to_vec());
        // "é" escrita como e + tilde suelta (NFD) no deja basura.
        assert_eq!(a_cp850("e\u{0301}"), b"e".to_vec());
        assert_eq!(a_cp850("日"), b"?".to_vec());
    }

    #[test]
    fn corta_por_palabras_con_sangria() {
        let r = envolver(b"  Sopa: ajiaco con pollo y mazorca", 16);
        assert_eq!(r, vec![b"  Sopa: ajiaco".to_vec(), b"  con pollo y".to_vec(), b"  mazorca".to_vec()]);
        assert!(r.iter().all(|x| x.len() <= 16));
        // Una palabra más larga que el renglón se parte.
        assert_eq!(envolver(b"abcdefghij", 4), vec![b"abcd".to_vec(), b"efgh".to_vec(), b"ij".to_vec()]);
        assert_eq!(envolver(b"", 10), vec![Vec::<u8>::new()]);
    }

    #[test]
    fn ticket_con_reinicio_tabla_tamanos_y_corte() {
        let t = ticket("## MESA 4\nMesero: Juan\n--\n## 2 x Almuerzo\n!! NOTA: sin cebolla", 58, false);
        assert_eq!(&t[..5], &[ESC, b'@', ESC, b't', TABLA_CP850]);
        assert!(t.ends_with(&[GS, b'V', 1]), "termina con el corte");
        let tiene = |x: &[u8]| t.windows(x.len()).any(|w| w == x);
        assert!(tiene(&[GS, b'!', 0x11]), "letra grande");
        assert!(tiene(&[GS, b'B', 1]), "nota invertida");
        assert!(tiene(&[b'-'; 32]), "raya de 32 en papel de 58 mm");
        assert!(!tiene(&[b'-'; 33]));
        assert!(tiene(b"2 x Almuerzo\n"));
        assert!(!tiene(b"## ") && !tiene(b"!! "), "las marcas no se imprimen");
        assert!(!tiene(b"REIMPRESI"));
        let copia = ticket("## MESA 4", 80, true);
        assert!(copia.windows(10).any(|w| w == b"REIMPRESI\xE0"), "la copia lo dice, con Ó en CP850");
    }
}
