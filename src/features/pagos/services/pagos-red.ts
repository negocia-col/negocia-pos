// PRP-032 · Fase 5b: hablar con la web de los pagos recibidos. Mismo token y
// misma URL que la sincronización (link-repo). Sin internet no pasa nada: se
// lanza SinConexion y el motor de pagos reintenta con calma.
import { fetch } from '@tauri-apps/plugin-http';
import { and, eq, isNotNull } from 'drizzle-orm';
import { getDb, ejecutarTransaccion } from '@/db';
import { cloudLink, pagosRecibidos } from '@/db/schema';
import { WEB_BASE_URL } from '@/features/sync/services/link-repo';
import { SinConexion } from '@/features/sync/lib/sin-conexion';
import { leerRespuestaPagos } from '../lib/cruce-pagos';
import { sqlGuardarCursorPagos, sqlGuardarPago, sqlMarcarSubido, sqlRespetarWeb } from './pagos-sql';

const URL_PAGOS = `${WEB_BASE_URL}/api/sync/pagos`;

/** La web rechazó el token de la caja (401/403). */
export class TokenRechazado extends Error {}

async function pedir(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch {
    throw new SinConexion();
  }
}

async function leerCursor(): Promise<number> {
  const [f] = await getDb().select({ c: cloudLink.bajadaPagos }).from(cloudLink).limit(1);
  return f?.c ?? 0;
}

/**
 * Baja los pagos nuevos (o repetidos) y los guarda junto con el cursor en UNA
 * transacción. Devuelve cuántos llegaron; null si la web aún no puede (sin
 * serie: 409, o una web vieja sin la ruta: 404).
 */
export async function bajarPagos(token: string, ahora: number = Date.now()): Promise<number | null> {
  const desde = await leerCursor();
  const resp = await pedir(`${URL_PAGOS}?desde=${desde}`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (resp.status === 401 || resp.status === 403) throw new TokenRechazado('La nube no reconoce esta caja.');
  if (resp.status === 404 || resp.status === 409) return null;
  const data: unknown = await resp.json().catch(() => null);
  if (!resp.ok) throw new Error('No se pudieron bajar los pagos recibidos.');
  const { pagos, cursor } = leerRespuestaPagos(data, desde);
  await ejecutarTransaccion([...pagos.map((p) => sqlGuardarPago(p, ahora)), sqlGuardarCursorPagos(cursor)]);
  return pagos.length;
}

/**
 * Sube cada asignación que la web aún no sabe. 200 → listo; 409 → otra caja ya
 * lo asignó a otra venta y se respeta la de la web. Cualquier otra cosa: se
 * para y se reintenta en la próxima vuelta (todo es idempotente).
 */
export async function subirAsignaciones(token: string): Promise<number> {
  const pendientes = await getDb()
    .select({ id: pagosRecibidos.id, venta: pagosRecibidos.ventaId, por: pagosRecibidos.asignadoPor })
    .from(pagosRecibidos)
    .where(and(isNotNull(pagosRecibidos.ventaId), eq(pagosRecibidos.asignadoSubido, false)));
  let subidas = 0;
  for (const p of pendientes) {
    if (!p.venta) continue;
    const resp = await pedir(URL_PAGOS, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ pago_id: p.id, venta: p.venta, asignado_por: p.por ?? 'cajero' }),
    });
    const data = (await resp.json().catch(() => ({}))) as { venta_actual?: unknown };
    if (resp.ok) {
      await ejecutarTransaccion([sqlMarcarSubido(p.id, p.venta)]);
      subidas++;
    } else if (resp.status === 409 && typeof data.venta_actual === 'string' && data.venta_actual) {
      await ejecutarTransaccion([sqlRespetarWeb(p.id, data.venta_actual)]);
    } else if (resp.status === 401 || resp.status === 403) {
      throw new TokenRechazado('La nube no reconoce esta caja.');
    } else {
      return subidas;
    }
  }
  return subidas;
}
