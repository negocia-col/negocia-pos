// PRP-030 · Fase 4: reglas de la impresora de cocina (puras). Rust repite las
// mismas en src-tauri/src/impresion/mod.rs (`validar_destino`): la caja valida
// antes de guardar y Rust antes de abrir la conexión.

export const PUERTO_POR_DEFECTO = 9100;
export const ANCHOS_MM = [80, 58] as const;
export type AnchoMm = (typeof ANCHOS_MM)[number];

export interface ConfigImpresora {
  ip: string;
  puerto: number;
  anchoMm: AnchoMm;
  activa: boolean;
}

/** IP de red local tipo 192.168.1.50 (IPv4). Devuelve la IP limpia o lanza error en palabras. */
export function validarIp(ip: string): string {
  const t = ip.trim();
  const partes = t.split('.');
  const ok =
    partes.length === 4 &&
    partes.every((p) => /^\d{1,3}$/.test(p) && Number(p) <= 255) &&
    Number(partes[0]) > 0 &&
    Number(partes[0]) < 224;
  if (!ok) throw new Error('Escribe la IP de la impresora así: 192.168.1.50 (sale en la hoja de prueba de la impresora).');
  return partes.map(Number).join('.');
}

/** Puerto: entero de 1 a 65535 (las impresoras de red usan 9100). */
export function validarPuerto(puerto: number): number {
  if (!Number.isInteger(puerto) || puerto < 1 || puerto > 65535) {
    throw new Error('El puerto debe ser un número de 1 a 65535 (casi siempre es 9100).');
  }
  return puerto;
}

export function validarAncho(ancho: number): AnchoMm {
  const a = ANCHOS_MM.find((x) => x === ancho);
  if (!a) throw new Error('El papel debe ser de 80 mm o de 58 mm.');
  return a;
}

/** Valida toda la configuración; devuelve la versión limpia. */
export function validarConfig(c: ConfigImpresora): ConfigImpresora {
  return { ip: validarIp(c.ip), puerto: validarPuerto(c.puerto), anchoMm: validarAncho(c.anchoMm), activa: c.activa };
}

/** Letras por renglón en letra normal: 48 en papel de 80 mm, 32 en 58 mm. */
export const columnas = (ancho: AnchoMm): number => (ancho === 58 ? 32 : 48);
