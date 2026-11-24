// PRP-030 · Fase 4: configurar y probar la impresora de cocina (de red).
// Imprimir lo hace Rust (src-tauri/src/impresion/): aquí solo se guarda la
// configuración y se le avisa al trabajador que hay algo en la cola.
import { invoke } from '@tauri-apps/api/core';
import { eq } from 'drizzle-orm';
import { getDb, ejecutarTransaccion } from '@/db';
import { impresoras } from '@/db/schema';
import { sentencia } from '@/features/restaurante/services/pedidos-sql';
import { PUERTO_POR_DEFECTO, validarConfig, type AnchoMm, type ConfigImpresora } from '../lib/impresora';

/** Id fijo: una sola impresora de cocina en esta versión. */
const ID_COCINA = 'cocina';

/** La configuración guardada, o null si nunca se configuró. */
export async function obtenerImpresora(): Promise<ConfigImpresora | null> {
  const [f] = await getDb().select().from(impresoras).where(eq(impresoras.id, ID_COCINA));
  if (!f) return null;
  return { ip: f.ip, puerto: f.puerto, anchoMm: f.anchoMm === 58 ? 58 : 80, activa: f.activa };
}

export const IMPRESORA_NUEVA: ConfigImpresora = { ip: '', puerto: PUERTO_POR_DEFECTO, anchoMm: 80, activa: true };

/** Guarda la impresora (valida IP, puerto y ancho). Al guardar se despierta la cola. */
export async function guardarImpresora(c: ConfigImpresora): Promise<void> {
  const v = validarConfig(c);
  await ejecutarTransaccion([
    sentencia(
      `INSERT INTO impresoras (id, nombre, ip, puerto, ancho_mm, activa) VALUES (?, 'Cocina', ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET ip = excluded.ip, puerto = excluded.puerto,
         ancho_mm = excluded.ancho_mm, activa = excluded.activa`,
      [ID_COCINA, v.ip, v.puerto, v.anchoMm, v.activa ? 1 : 0]
    ),
  ]);
  avisarImpresora();
}

/** Imprime la hoja de prueba (tildes, ñ, ½). Lanza el error en palabras si no responde. */
export async function probarImpresora(ip: string, puerto: number, ancho: AnchoMm): Promise<void> {
  const v = validarConfig({ ip, puerto, anchoMm: ancho, activa: true });
  try {
    await invoke('probar_impresora', { ip: v.ip, puerto: v.puerto, ancho: v.anchoMm });
  } catch (e) {
    throw new Error(typeof e === 'string' ? e : e instanceof Error ? e.message : String(e));
  }
}

/**
 * Le avisa al trabajador de impresión que hay algo nuevo en la cola. Si el
 * aviso no llega (o corre fuera de Tauri, como en las pruebas), no pasa nada:
 * el trabajador revisa la cola solo cada ~2 s.
 */
export function avisarImpresora(): void {
  try {
    invoke('despertar_impresion').catch(() => {});
  } catch {
    // Fuera de Tauri: el trabajador no existe. La comanda ya quedó guardada.
  }
}
