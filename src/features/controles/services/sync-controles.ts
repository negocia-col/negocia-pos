import { fetch } from '@tauri-apps/plugin-http';
import { eq } from 'drizzle-orm';
import { getDb, ejecutarTransaccion } from '@/db';
import { cloudLink, equiposControl, controlEquipo, controlIntentos } from '@/db/schema';
import { sentencia } from '@/features/restaurante/services/pedidos-sql';
import { WEB_BASE_URL } from '@/features/sync/services/link-repo';
import { SinConexion } from '@/features/sync/lib/sin-conexion';
import { construirSentenciasRespuesta, leerRespuesta, type PendientesControles } from '../lib/sync-controles-lib';

/**
 * PRP-034 — sincronización de controles, UN paso de dos vías (POST /api/sync/controles).
 * Manda lo pendiente (equipos, enlaces, intentos) y recibe el estado completo de la empresa.
 * Todo idempotente. Se llama al final de cada sincronización y NUNCA la rompe: si falla,
 * se queda para el próximo ciclo (menos SinConexion, que el motor ya sabe tratar).
 */

const MAX_FILAS = 2000;
/** Con el módulo apagado solo se pregunta cada tanto si la web ya lo activó. */
const SONDEO_MS = 60 * 60 * 1000;
let ultimoSondeo = 0;

async function leerPendientes(): Promise<PendientesControles> {
  const db = getDb();
  const equipos = await db
    .select({ nombre: equiposControl.nombre, nombre_norm: equiposControl.nombreNorm, marca: equiposControl.marca })
    .from(equiposControl).where(eq(equiposControl.pendiente, true)).limit(MAX_FILAS);
  const enlaces = await db
    .select({ product_id: controlEquipo.productId, equipo_norm: equiposControl.nombreNorm })
    .from(controlEquipo).innerJoin(equiposControl, eq(equiposControl.id, controlEquipo.equipoId))
    .where(eq(controlEquipo.pendiente, true)).limit(MAX_FILAS);
  const intentos = await db
    .select({ id: controlIntentos.id, product_id: controlIntentos.productId, equipo_norm: equiposControl.nombreNorm,
      sirvio: controlIntentos.sirvio, at: controlIntentos.at })
    .from(controlIntentos).innerJoin(equiposControl, eq(equiposControl.id, controlIntentos.equipoId))
    .where(eq(controlIntentos.synced, false)).limit(MAX_FILAS);
  return { equipos, enlaces, intentos: intentos.map((i) => ({ ...i, at: i.at.toISOString() })) };
}

async function moduloActivo(): Promise<boolean> {
  const [f] = await getDb().select({ a: cloudLink.controlesActivo }).from(cloudLink).where(eq(cloudLink.id, 1)).limit(1);
  return f?.a === true;
}

export async function sincronizarControles(token: string): Promise<void> {
  try {
    const pendientes = await leerPendientes();
    const hayPendientes = pendientes.equipos.length + pendientes.enlaces.length + pendientes.intentos.length > 0;
    if (!hayPendientes && !(await moduloActivo())) {
      if (Date.now() - ultimoSondeo < SONDEO_MS) return;
    }
    ultimoSondeo = Date.now();

    let resp: Response;
    try {
      resp = await fetch(`${WEB_BASE_URL}/api/sync/controles`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(pendientes),
      });
    } catch {
      throw new SinConexion();
    }
    if (!resp.ok) return; // web sin la ruta (404) o con error: no es un problema de la caja
    const r = leerRespuesta(await resp.json().catch(() => null));
    if (!r) return;
    await ejecutarTransaccion(construirSentenciasRespuesta(r).map((s) => sentencia(s.sql, s.params)));
  } catch (e) {
    if (e instanceof SinConexion) throw e;
    console.warn('[sync] controles:', e);
  }
}
