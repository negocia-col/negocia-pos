import { eq } from 'drizzle-orm';
import { getDb } from '@/db';
import { cloudLink } from '@/db/schema';
import { obtenerNegocio, type Negocio } from './business-repo';
import {
  formatoDesdeLocal,
  formatoDesdeWeb,
  normalizarReciboWeb,
  type FormatoRecibo,
  type ReciboWeb,
} from '../lib/formato-recibo';

/**
 * PRP-029 · Fase 6 — de dónde sale el recibo que imprime la caja.
 *
 * Vinculada y con el formato de la web ya bajado → el de la web (aunque lleve
 * días sin internet: es lo último que bajó). Si no → el formato local de la
 * pestaña Negocio, como siempre. NUNCA un recibo vacío: si algo falla al leer,
 * sale el formato local o, en el peor caso, "NegocIA POS".
 */

export interface EstadoRecibo {
  /** La caja está vinculada a la nube: el formato se edita en la web. */
  vinculada: boolean;
  formato: FormatoRecibo;
}

const NEGOCIO_VACIO: Negocio = {
  nombre: '',
  nit: null,
  direccion: null,
  telefono: null,
  logo: null,
  recibo: { arriba: [], abajo: [] },
  tipoNegocio: 'store',
  propinaSugeridaPct: 10,
};

async function leerVinculo(): Promise<{ web: ReciboWeb | null; empresa: string | null } | null> {
  const [f] = await getDb()
    .select({ web: cloudLink.reciboWeb, empresa: cloudLink.companyName })
    .from(cloudLink)
    .limit(1);
  if (!f) return null;
  let web: ReciboWeb | null = null;
  try {
    web = f.web ? normalizarReciboWeb(JSON.parse(f.web)) : null;
  } catch {
    web = null; // JSON dañado: se imprime con el local hasta la próxima bajada
  }
  return { web, empresa: f.empresa ?? null };
}

/** Estado del recibo para la pestaña Negocio y para imprimir. */
export async function obtenerEstadoRecibo(negocio?: Negocio): Promise<EstadoRecibo> {
  const n = negocio ?? (await obtenerNegocio().catch(() => NEGOCIO_VACIO));
  const vinculo = await leerVinculo().catch(() => null);
  if (vinculo?.web) {
    return { vinculada: true, formato: formatoDesdeWeb(vinculo.web, vinculo.empresa || n.nombre) };
  }
  return { vinculada: vinculo !== null, formato: formatoDesdeLocal(n) };
}

/** El formato con el que se imprime hoy (recibo, cotización, reporte). */
export async function obtenerFormatoRecibo(): Promise<FormatoRecibo> {
  return (await obtenerEstadoRecibo()).formato;
}

/** Huella del recibo que tiene la caja ('' si nunca bajó; null si no está vinculada). */
export async function leerMarcaRecibo(): Promise<string | null> {
  const [f] = await getDb().select({ marca: cloudLink.reciboMarca }).from(cloudLink).limit(1);
  if (!f) return null;
  return f.marca ?? '';
}

/** Guarda el formato que bajó de la web y su huella. */
export async function guardarReciboWeb(marca: string, config: ReciboWeb): Promise<void> {
  await getDb()
    .update(cloudLink)
    .set({ reciboWeb: JSON.stringify(config), reciboMarca: marca })
    .where(eq(cloudLink.id, 1));
}
