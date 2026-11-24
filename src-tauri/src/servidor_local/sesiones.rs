//! PRP-030 · Fase 5: sesiones de los meseros y freno a los PIN errados.
//!
//! Todo vive en memoria: si la caja se reinicia, el mesero vuelve a entrar con
//! su PIN (no hay token guardado en ningún lado). Una sesión dura un turno
//! largo (14 h). 5 PIN errados desde una misma IP la bloquean 5 minutos.

use std::collections::HashMap;
use std::net::IpAddr;
use std::sync::Mutex;
use std::time::{Duration, Instant};

pub const DURACION_SESION: Duration = Duration::from_secs(14 * 60 * 60);
pub const MAX_FALLOS: u32 = 5;
pub const BLOQUEO: Duration = Duration::from_secs(5 * 60);
/// Fallos más viejos que esto se olvidan (no se acumulan errores de días).
const OLVIDO: Duration = Duration::from_secs(15 * 60);

#[derive(Clone, Debug, PartialEq)]
pub struct Sesion {
    pub usuario_id: String,
    pub nombre: String,
    expira: Instant,
}

struct Fallos {
    cuantos: u32,
    ultimo: Instant,
    bloqueado_hasta: Option<Instant>,
}

#[derive(Default)]
pub struct Sesiones {
    activas: Mutex<HashMap<String, Sesion>>,
    fallos: Mutex<HashMap<IpAddr, Fallos>>,
}

/// 32 bytes aleatorios del sistema en hex (64 letras).
pub fn token_nuevo() -> String {
    let mut b = [0u8; 32];
    getrandom::getrandom(&mut b).expect("el sistema no dio números aleatorios");
    b.iter().map(|x| format!("{x:02x}")).collect()
}

impl Sesiones {
    pub fn crear(&self, usuario_id: &str, nombre: &str) -> String {
        let token = token_nuevo();
        let mut activas = self.activas.lock().unwrap_or_else(|e| e.into_inner());
        let ahora = Instant::now();
        activas.retain(|_, s| s.expira > ahora);
        let sesion = Sesion { usuario_id: usuario_id.into(), nombre: nombre.into(), expira: ahora + DURACION_SESION };
        activas.insert(token.clone(), sesion);
        token
    }

    /// La sesión del token, si existe y no venció.
    pub fn buscar(&self, token: &str) -> Option<Sesion> {
        let activas = self.activas.lock().unwrap_or_else(|e| e.into_inner());
        activas.get(token).filter(|s| s.expira > Instant::now()).cloned()
    }

    pub fn cerrar(&self, token: &str) {
        self.activas.lock().unwrap_or_else(|e| e.into_inner()).remove(token);
    }

    /// Un intento de PIN desde `ip`. Se cuenta ANTES de verificar (así cien
    /// intentos a la vez no se cuelan antes del bloqueo): Ok(intentos que
    /// quedan después de este, 0 = este es el último) o Err(segundos de bloqueo).
    /// Si el PIN resulta correcto, `acierto` borra la cuenta.
    pub fn intentar(&self, ip: IpAddr) -> Result<u32, u64> {
        let ahora = Instant::now();
        let mut fallos = self.fallos.lock().unwrap_or_else(|e| e.into_inner());
        fallos.retain(|_, f| ahora.duration_since(f.ultimo) < OLVIDO || f.bloqueado_hasta.is_some_and(|h| h > ahora));
        let f = fallos.entry(ip).or_insert(Fallos { cuantos: 0, ultimo: ahora, bloqueado_hasta: None });
        match f.bloqueado_hasta {
            Some(hasta) if hasta > ahora => return Err((hasta - ahora).as_secs().max(1)),
            Some(_) => {
                f.cuantos = 0;
                f.bloqueado_hasta = None;
            }
            None => {}
        }
        f.cuantos += 1;
        f.ultimo = ahora;
        if f.cuantos >= MAX_FALLOS {
            f.bloqueado_hasta = Some(ahora + BLOQUEO);
        }
        Ok(MAX_FALLOS - f.cuantos.min(MAX_FALLOS))
    }

    /// PIN correcto: la IP queda limpia.
    pub fn acierto(&self, ip: IpAddr) {
        self.fallos.lock().unwrap_or_else(|e| e.into_inner()).remove(&ip);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cinco_errados_bloquean_solo_esa_ip() {
        let s = Sesiones::default();
        let ip: IpAddr = "192.168.1.20".parse().unwrap();
        let otra: IpAddr = "192.168.1.21".parse().unwrap();
        for i in 1..=MAX_FALLOS {
            assert_eq!(s.intentar(ip), Ok(MAX_FALLOS - i), "intento {i}");
        }
        let Err(seg) = s.intentar(ip) else { panic!("el sexto debía quedar bloqueado") };
        assert!(seg > 290 && seg <= 300, "unos 5 minutos: {seg}");
        assert_eq!(s.intentar(otra), Ok(MAX_FALLOS - 1), "otro celular sigue entrando");
    }

    #[test]
    fn acertar_limpia_los_intentos() {
        let s = Sesiones::default();
        let ip: IpAddr = "10.0.0.5".parse().unwrap();
        for _ in 0..MAX_FALLOS - 1 {
            s.intentar(ip).unwrap();
        }
        s.acierto(ip);
        assert_eq!(s.intentar(ip), Ok(MAX_FALLOS - 1), "tras acertar, cuenta desde cero");
    }

    #[test]
    fn sesion_con_token_largo_y_cierre() {
        let s = Sesiones::default();
        let t = s.crear("u1", "Juan");
        assert_eq!(t.len(), 64);
        assert_ne!(t, s.crear("u1", "Juan"), "cada entrada da un token distinto");
        assert_eq!(s.buscar(&t).map(|x| x.nombre), Some("Juan".to_string()));
        assert!(s.buscar("no-existe").is_none());
        s.cerrar(&t);
        assert!(s.buscar(&t).is_none());
    }
}
