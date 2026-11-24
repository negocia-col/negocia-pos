//! PRP-030 · Fase 5: verificación del PIN en Rust con el MISMO PBKDF2 que
//! src/features/auth/lib/pin.ts. Formato guardado: `pbkdf2$<iter>$<salt>$<hash>`
//! (hex, SHA-256, 256 bits). Si no diera igual, ningún mesero podría entrar:
//! la prueba cruzada usa un hash generado por pin.ts.

/// Tope de vueltas aceptado: un hash raro en la base no debe colgar el servidor.
const MAX_ITERACIONES: u32 = 10_000_000;

fn de_hex(hex: &str) -> Option<Vec<u8>> {
    if !hex.len().is_multiple_of(2) || !hex.is_ascii() {
        return None;
    }
    (0..hex.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&hex[i..i + 2], 16).ok())
        .collect()
}

/// Comparación en tiempo constante (no revela cuántos bytes coinciden).
fn iguales(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// ¿El PIN corresponde al hash guardado? Un hash mal formado = no.
pub fn verificar(pin: &str, guardado: &str) -> bool {
    let partes: Vec<&str> = guardado.split('$').collect();
    let [marca, iter, sal, hash] = partes.as_slice() else { return false };
    if *marca != "pbkdf2" {
        return false;
    }
    let Ok(iter) = iter.parse::<u32>() else { return false };
    let (Some(sal), Some(esperado)) = (de_hex(sal), de_hex(hash)) else { return false };
    if iter == 0 || iter > MAX_ITERACIONES || esperado.len() != 32 {
        return false;
    }
    let mut obtenido = [0u8; 32];
    pbkdf2::pbkdf2_hmac::<sha2::Sha256>(pin.as_bytes(), &sal, iter, &mut obtenido);
    iguales(&obtenido, &esperado)
}

/// Solo dígitos, de 4 a 6 (lo mismo que exige la caja).
pub fn forma_valida(pin: &str) -> bool {
    (4..=6).contains(&pin.len()) && pin.bytes().all(|b| b.is_ascii_digit())
}

#[cfg(test)]
pub mod tests {
    use super::*;

    #[derive(serde::Deserialize)]
    pub struct CasoPin {
        pub pin: String,
        pub otro: String,
        pub hash: String,
    }

    #[derive(serde::Deserialize)]
    struct Casos {
        pin: CasoPin,
    }

    pub fn caso_ts() -> CasoPin {
        serde_json::from_str::<Casos>(include_str!("casos_cruzados.json")).unwrap().pin
    }

    /// El hash lo generó `hashPin` de pin.ts (120.000 vueltas): Rust lo acepta
    /// con el PIN correcto y lo rechaza con otro.
    #[test]
    fn verifica_un_hash_hecho_por_pin_ts() {
        let c = caso_ts();
        assert!(c.hash.starts_with("pbkdf2$120000$"));
        assert!(verificar(&c.pin, &c.hash), "el PIN correcto debe entrar");
        assert!(!verificar(&c.otro, &c.hash), "otro PIN no");
    }

    #[test]
    fn hash_mal_formado_no_entra() {
        let c = caso_ts();
        assert!(!verificar(&c.pin, "texto plano"));
        assert!(!verificar(&c.pin, &c.hash.replacen("pbkdf2", "sha1", 1)));
        assert!(!verificar(&c.pin, &c.hash.replacen("120000", "0", 1)));
        assert!(!verificar(&c.pin, &c.hash.replacen("120000", "4000000000", 1)));
        assert!(!verificar(&c.pin, &format!("{}0", c.hash)));
        assert!(forma_valida("2580") && forma_valida("123456"));
        assert!(!forma_valida("123") && !forma_valida("1234567") && !forma_valida("12a4") && !forma_valida("١٢٣٤"));
    }
}
