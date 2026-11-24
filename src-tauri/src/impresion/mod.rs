//! PRP-030 · Fase 4: impresión de comandas en la impresora de cocina (red, TCP 9100).
//!
//! La caja (y en la fase 5 el servidor de meseros) solo INSERTA en la tabla
//! `comandas`; el trabajador de `cola.rs` imprime lo pendiente. Primero se
//! guarda, luego se imprime: un pedido nunca se pierde porque falle el papel.

pub mod cola;
pub mod escpos;

use std::net::{Ipv4Addr, SocketAddrV4};
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{Emitter, Manager};
use tokio::sync::Notify;

/// Evento que escucha la pantalla de Mesas para refrescar el estado de la cola.
pub const EVENTO_COLA: &str = "comandas-cambio";

/// Aviso para que el trabajador revise la cola ya (sin esperar su vuelta).
pub struct Despertador(pub Arc<Notify>);

/// Misma regla que la caja (src/features/impresoras/lib/impresora.ts): IPv4 de
/// red local (primer número 1–223) y puerto 1–65535.
pub fn validar_destino(ip: &str, puerto: i64) -> Result<SocketAddrV4, String> {
    let ip: Ipv4Addr = ip
        .trim()
        .parse()
        .map_err(|_| format!("La IP de la impresora no es válida: \"{ip}\" (debe ser como 192.168.1.50)"))?;
    let primero = ip.octets()[0];
    if primero == 0 || primero >= 224 {
        return Err(format!("La IP de la impresora no es válida: {ip}"));
    }
    let puerto = u16::try_from(puerto)
        .ok()
        .filter(|p| *p > 0)
        .ok_or_else(|| format!("El puerto {puerto} no es válido (casi siempre es 9100)"))?;
    Ok(SocketAddrV4::new(ip, puerto))
}

fn validar_ancho(ancho: i64) -> Result<i64, String> {
    if ancho == 58 || ancho == 80 {
        Ok(ancho)
    } else {
        Err("El papel debe ser de 80 mm o de 58 mm".to_string())
    }
}

/// La hoja de prueba: tildes, ñ, ½ y una regla para ver si el ancho es el correcto.
fn pagina_prueba(ancho: i64) -> String {
    let cols = escpos::columnas(ancho);
    let regla: String = (1..=cols).map(|i| char::from(b'0' + (i % 10) as u8)).collect();
    format!(
        "## PRUEBA DE IMPRESORA\nNegocIA POS · cocina\nPapel de {ancho} mm: {cols} letras por renglón\n{regla}\n--\n\
         ## 1 x Ajiaco con pollo\nAjiaco con pollo — sin cebolla, término ½ · Ñandú ¿Sí? ¡Listo!\n\
         !! NOTA: sin cebolla, término ½\n--\nSi las tildes y la ñ salen bien, ¡quedó lista!"
    )
}

/// Imprime la hoja de prueba con la IP, puerto y ancho que está escribiendo el
/// dueño (aún sin guardar). Devuelve el error en palabras si no responde.
#[tauri::command]
pub async fn probar_impresora(ip: String, puerto: i64, ancho: i64) -> Result<(), String> {
    let destino = validar_destino(&ip, puerto)?;
    let ancho = validar_ancho(ancho)?;
    escpos::enviar(destino, &escpos::ticket(&pagina_prueba(ancho), ancho, false)).await
}

/// La caja acaba de encolar una comanda: que el trabajador la imprima ya.
#[tauri::command]
pub fn despertar_impresion(despertador: tauri::State<'_, Despertador>) {
    despertador.0.notify_one();
}

/// Arranca el trabajador de impresión (uno solo) en segundo plano.
pub fn iniciar(app: &tauri::AppHandle, ruta: PathBuf) {
    let aviso = Arc::new(Notify::new());
    app.manage(Despertador(aviso.clone()));
    let emisor = app.clone();
    tauri::async_runtime::spawn(async move {
        cola::trabajar(ruta, aviso, move || {
            let _ = emisor.emit(EVENTO_COLA, ());
        })
        .await;
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn valida_ip_y_puerto() {
        assert_eq!(validar_destino("192.168.1.50", 9100).unwrap().to_string(), "192.168.1.50:9100");
        assert!(validar_destino("192.168.1", 9100).is_err());
        assert!(validar_destino("192.168.1.500", 9100).is_err());
        assert!(validar_destino("impresora.local", 9100).is_err());
        assert!(validar_destino("0.0.0.0", 9100).is_err());
        assert!(validar_destino("255.255.255.255", 9100).is_err());
        assert!(validar_destino("192.168.1.50", 0).is_err());
        assert!(validar_destino("192.168.1.50", 70000).is_err());
        assert!(validar_ancho(58).is_ok() && validar_ancho(80).is_ok() && validar_ancho(72).is_err());
    }

    #[test]
    fn la_hoja_de_prueba_trae_tildes_y_cabe_en_el_papel() {
        let t = escpos::ticket(&pagina_prueba(58), 58, false);
        assert!(t.windows(5).any(|w| w == escpos::a_cp850("Ñandú")));
        assert!(t.windows(1).any(|w| w == [0xAB]), "½ en CP850");
        assert!(t.windows(33).all(|w| w.iter().any(|b| *b == b'\n' || *b < 0x20)), "ningún renglón pasa de 32");
    }

    /// Mensaje legible cuando la impresora no responde (sin red real: puerto cerrado).
    #[tokio::test]
    async fn probar_impresora_apagada_dice_que_revisar() {
        let puerto = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let e = probar_impresora("127.0.0.1".into(), i64::from(puerto), 80).await.unwrap_err();
        assert_eq!(
            e,
            format!("No responde la impresora en 127.0.0.1:{puerto} — revisa que esté prendida y en la misma red")
        );
        assert!(probar_impresora("192.168.1.".into(), 9100, 80).await.unwrap_err().contains("IP"));
    }
}
