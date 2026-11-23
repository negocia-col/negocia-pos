import { fetch } from '@tauri-apps/plugin-http';
import { getDb } from '@/db';
import { cloudLink } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { WEB_BASE_URL } from './link-repo';
import { aplicarPagina, type CursorBajada, type PaginaBajada } from './bajada-aplicador';
import { SinConexion } from '../lib/sin-conexion';
import type { ProgresoSync } from '../lib/politica-sync';
import { leerMarcaRecibo } from '@/features/negocio/services/recibo-repo';
import { guardarTipoNegocio } from '@/features/negocio/services/business-repo';
import { aplicarRecibo, leerBloqueRecibo, sembradorHttp, type BloqueRecibo } from './sync-recibo';

/**
 * PRP-029 · Fase 4: la caja BAJA lo que cambió en la web (precios, productos
 * nuevos o desactivados, formas de cobro, clientes, stock vendido o entrado en
 * la web o en otra caja, borrados). Se llama después de cada subida.
 *
 * Por páginas: cada página se aplica en una transacción junto con su cursor.
 * Si algo falla a mitad, lo aplicado queda y lo demás se pide la próxima vez.
 *
 * Fase 6: la primera página manda la huella del recibo que tiene la caja y,
 * si el de la web cambió, lo trae (y la caja lo guarda o siembra el suyo).
 *
 * Fase 7: manda su cursor de fiados y baja fiados y abonos de la web.
 */

/** Páginas por sincronización: si queda más, el motor da otra vuelta de inmediato. */
const MAX_PAGINAS = 20;

/** La web todavía no tiene la bajada (versión vieja desplegada). */
export class BajadaNoDisponible extends Error {}

export interface ResultadoBajada {
  /** Filas de catálogo, movimientos y borrados recibidos. */
  recibidos: number;
  /** true si quedó más por bajar (siguiente sincronización). */
  pendiente: boolean;
  formasEnConflicto: string[];
}

/** Refresca el nombre de la empresa (si la renombraron en la web). */
async function guardarNombreEmpresa(nombre: string): Promise<void> {
  await getDb().update(cloudLink).set({ companyName: nombre }).where(eq(cloudLink.id, 1));
}

async function leerCursor(): Promise<CursorBajada> {
  const [f] = await getDb()
    .select({
      catalogo: cloudLink.bajadaCatalogo,
      stock: cloudLink.bajadaStock,
      borrados: cloudLink.bajadaBorrados,
      at: cloudLink.bajadaAt,
      fiados: cloudLink.bajadaFiados,
    })
    .from(cloudLink)
    .limit(1);
  if (!f) throw new Error('Esta caja no está conectada a la nube.');
  return {
    catalogo: f.catalogo ?? 0, stock: f.stock ?? 0, borrados: f.borrados ?? 0, at: f.at ?? null,
    fiados: f.fiados ?? 0,
  };
}

function lista<T>(v: unknown): T[] {
  return Array.isArray(v) ? (v as T[]) : [];
}

/** Lee y valida lo mínimo de la respuesta (el resto lo filtra la base al aplicar). */
function leerPagina(data: Record<string, unknown>, anterior: CursorBajada): PaginaBajada {
  const c = (data.cursor ?? {}) as Record<string, unknown>;
  const num = (v: unknown, def: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : def);
  const cursor: CursorBajada = {
    catalogo: num(c.catalogo, anterior.catalogo),
    stock: num(c.stock, anterior.stock),
    borrados: num(c.borrados, anterior.borrados),
    at: typeof c.at === 'string' ? c.at : null,
    // Una web vieja no lo manda: el cursor local se queda como está.
    fiados: typeof c.fiados === 'number' && Number.isFinite(c.fiados) && c.fiados >= 0 ? c.fiados : undefined,
  };
  return {
    productos: lista(data.productos),
    categorias: lista(data.categorias),
    proveedores: lista(data.proveedores),
    clientes: lista(data.clientes),
    formas: lista(data.formas),
    movimientos: lista(data.movimientos),
    borrados: lista(data.borrados),
    fiados: lista(data.fiados),
    cursor,
    hay_mas: data.hay_mas === true,
  };
}

type PaginaConEmpresa = PaginaBajada & {
  empresa: string | null;
  /** PRP-030: tipo de negocio de la empresa ('restaurant', 'store'…). null = la web no lo manda. */
  tipoNegocio: string | null;
  recibo: BloqueRecibo | null;
};

/** Solo un código corto en minúsculas ('restaurant'); cualquier otra cosa se ignora. */
export function leerTipoNegocio(v: unknown): string | null {
  return typeof v === 'string' && /^[a-z_]{1,30}$/.test(v) ? v : null;
}

async function pedirPagina(token: string, cursor: CursorBajada, marcaRecibo: string | null): Promise<PaginaConEmpresa> {
  const q = new URLSearchParams({
    catalogo: String(cursor.catalogo),
    stock: String(cursor.stock),
    borrados: String(cursor.borrados),
    // Fase 7: la caja entiende fiados y abonos de la web.
    fiados: String(cursor.fiados ?? 0),
  });
  if (cursor.at) q.set('at', cursor.at);
  // '' = la caja entiende de recibos pero nunca bajó uno (la web lo manda).
  if (marcaRecibo !== null) q.set('recibo', marcaRecibo);
  let resp: Response;
  try {
    resp = await fetch(`${WEB_BASE_URL}/api/sync/pull?${q}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch {
    throw new SinConexion();
  }
  if (resp.status === 404) throw new BajadaNoDisponible('La nube aún no envía cambios a la caja.');
  const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
  if (!resp.ok) {
    throw new Error(typeof data.error === 'string' ? data.error : 'No se pudieron bajar los cambios de la web.');
  }
  const empresa = typeof data.empresa === 'string' && data.empresa.trim() ? data.empresa.trim() : null;
  return {
    ...leerPagina(data, cursor),
    empresa,
    tipoNegocio: leerTipoNegocio(data.tipo_negocio),
    recibo: leerBloqueRecibo(data.recibo),
  };
}

/** Baja y aplica lo que cambió en la web, página por página. */
export async function bajarCambios(
  token: string,
  op: { alAvanzar?: (p: ProgresoSync) => void; ceder?: () => Promise<void> } = {}
): Promise<ResultadoBajada> {
  const total: ResultadoBajada = { recibidos: 0, pendiente: false, formasEnConflicto: [] };
  let cursor = await leerCursor();
  op.alAvanzar?.({ fase: 'bajando', hechos: 0, total: null });
  for (let i = 0; i < MAX_PAGINAS; i++) {
    // Entre páginas la pantalla respira (computador lento, cobro en curso).
    if (i > 0) await op.ceder?.();
    // El recibo solo se pregunta en la primera página.
    const marcaRecibo = i === 0 ? await leerMarcaRecibo().catch(() => null) : null;
    const pagina = await pedirPagina(token, cursor, marcaRecibo);
    if (pagina.empresa && i === 0) await guardarNombreEmpresa(pagina.empresa).catch(() => undefined);
    if (pagina.tipoNegocio && i === 0) await guardarTipoNegocio(pagina.tipoNegocio).catch(() => undefined);
    // Un recibo que no se pudo guardar o sembrar no frena la bajada: se reintenta en la próxima.
    if (i === 0) await aplicarRecibo(pagina.recibo, sembradorHttp(token)).catch(() => undefined);
    const r = await aplicarPagina(pagina);
    total.recibidos += r.recibidos;
    total.formasEnConflicto.push(...r.formasEnConflicto);
    op.alAvanzar?.({ fase: 'bajando', hechos: total.recibidos, total: null });
    // Si la web no mandó cursor de fiados, se conserva el que había.
    cursor = { ...pagina.cursor, fiados: pagina.cursor.fiados ?? cursor.fiados };
    if (!pagina.hay_mas) return total;
  }
  total.pendiente = true;
  return total;
}
