//! PRP-030 · Fase 5: la IP de la caja en la red del local y el QR para que el
//! mesero entre. Todo local: el QR se arma aquí, sin internet.

use std::net::{IpAddr, Ipv4Addr, UdpSocket};

/// ¿IPv4 de red de casa/local? (10.x, 172.16–31.x, 192.168.x).
fn es_privada(ip: Ipv4Addr) -> bool {
    ip.is_private() && !ip.is_loopback() && !ip.is_link_local()
}

/// Nombres de adaptadores que no son el wifi/cable del local (máquinas virtuales, VPN).
fn es_virtual(nombre: &str) -> bool {
    let n = nombre.to_lowercase();
    ["vethernet", "virtualbox", "vmware", "docker", "vboxnet", "utun", "bridge", "hyper-v", "wsl", "tailscale", "zerotier"]
        .iter()
        .any(|v| n.contains(v))
}

/// La IP por la que sale el tráfico (la de la red principal). Un "connect" de
/// UDP no envía nada: solo pregunta al sistema qué interfaz usaría.
fn ip_principal() -> Option<Ipv4Addr> {
    let s = UdpSocket::bind("0.0.0.0:0").ok()?;
    s.connect("8.8.8.8:80").ok()?;
    match s.local_addr().ok()?.ip() {
        IpAddr::V4(ip) if es_privada(ip) => Some(ip),
        _ => None,
    }
}

/// Preferencia cuando no hay ruta principal: 192.168 > 10 > 172.
fn peso(ip: &Ipv4Addr) -> u8 {
    match ip.octets()[0] {
        192 => 0,
        10 => 1,
        _ => 2,
    }
}

/// IPs privadas de la caja, la principal primero (sin repetir).
pub fn ips_locales() -> Vec<Ipv4Addr> {
    let mut otras: Vec<Ipv4Addr> = local_ip_address::list_afinet_netifas()
        .unwrap_or_default()
        .into_iter()
        .filter(|(nombre, _)| !es_virtual(nombre))
        .filter_map(|(_, ip)| match ip {
            IpAddr::V4(v4) if es_privada(v4) => Some(v4),
            _ => None,
        })
        .collect();
    otras.sort_by_key(peso);
    let mut todas: Vec<Ipv4Addr> = ip_principal().into_iter().collect();
    for ip in otras {
        if !todas.contains(&ip) {
            todas.push(ip);
        }
    }
    todas
}

pub fn url(ip: Ipv4Addr, puerto: u16) -> String {
    format!("http://{ip}:{puerto}")
}

/// El QR como cuadrícula: `ancho` × `ancho` celdas, '1' = negro. La pantalla lo dibuja.
#[derive(serde::Serialize, Debug, PartialEq)]
pub struct Qr {
    pub ancho: usize,
    pub celdas: String,
}

pub fn qr(texto: &str) -> Result<Qr, String> {
    let codigo = qrcode::QrCode::new(texto.as_bytes()).map_err(|e| e.to_string())?;
    let celdas = codigo
        .to_colors()
        .iter()
        .map(|c| if *c == qrcode::Color::Dark { '1' } else { '0' })
        .collect();
    Ok(Qr { ancho: codigo.width(), celdas })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn solo_ips_de_la_red_local() {
        assert!(es_privada("192.168.1.10".parse().unwrap()));
        assert!(es_privada("10.0.0.2".parse().unwrap()));
        assert!(es_privada("172.20.1.1".parse().unwrap()));
        assert!(!es_privada("127.0.0.1".parse().unwrap()));
        assert!(!es_privada("169.254.3.3".parse().unwrap()));
        assert!(!es_privada("8.8.8.8".parse().unwrap()));
        assert!(es_virtual("vEthernet (WSL)") && !es_virtual("Wi-Fi") && !es_virtual("en0"));
        for ip in ips_locales() {
            assert!(es_privada(ip));
        }
    }

    #[test]
    fn el_qr_lleva_la_direccion() {
        let u = url("192.168.1.10".parse().unwrap(), 8787);
        assert_eq!(u, "http://192.168.1.10:8787");
        let q = qr(&u).unwrap();
        assert_eq!(q.celdas.len(), q.ancho * q.ancho);
        assert!(q.ancho >= 21, "un QR mide al menos 21 celdas");
        assert_eq!(&q.celdas[..7], "1111111", "esquina de posicionamiento");
    }
}
