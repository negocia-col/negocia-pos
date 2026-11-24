// PRP-030 · Fase 5: lógica pura de "Meseros en celular" en la caja (sin base ni Tauri).

/** Puerto fijo del servidor de meseros (el mismo de src-tauri/src/servidor_local). */
export const PUERTO_MESEROS = 8787;

/** El QR que arma Rust: `ancho` × `ancho` celdas, '1' = negro. */
export interface CuadriculaQr {
  ancho: number;
  celdas: string;
}

/**
 * El QR como una sola ruta SVG (un cuadrito por celda negra). Se dibuja con
 * `viewBox="0 0 ancho ancho"` más el margen blanco: sin librerías ni internet.
 */
export function rutaQr(qr: CuadriculaQr, margen = 4): string {
  if (qr.celdas.length !== qr.ancho * qr.ancho) throw new Error('El QR llegó incompleto.');
  const partes: string[] = [];
  for (let i = 0; i < qr.celdas.length; i++) {
    if (qr.celdas[i] !== '1') continue;
    const x = (i % qr.ancho) + margen;
    const y = Math.floor(i / qr.ancho) + margen;
    partes.push(`M${x} ${y}h1v1h-1z`);
  }
  return partes.join('');
}

/** "http://192.168.1.10:8787" → "192.168.1.10:8787" (para leerla en voz alta). */
export function direccionCorta(url: string): string {
  return url.replace(/^https?:\/\//, '').replace(/\/$/, '');
}
