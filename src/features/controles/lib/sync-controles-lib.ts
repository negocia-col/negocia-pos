import { newId } from '@/shared/lib/id';

/**
 * PRP-034 — parte PURA de la sincronización de controles: la forma de lo que se
 * manda y se recibe, y las sentencias SQL con que la caja aplica la respuesta.
 * Sin red ni base: se prueba sola y con SQLite real (ver controles.test.ts).
 */

export interface EquipoSync { nombre: string; nombre_norm: string; marca: string }
export interface PendientesControles {
  equipos: EquipoSync[];
  enlaces: { product_id: string; equipo_norm: string }[];
  intentos: { id: string; product_id: string; equipo_norm: string; sirvio: boolean; at: string }[];
}
export interface RespuestaControles {
  equipos: EquipoSync[];
  enlaces: { product_id: string; equipo_norm: string; sirvio: number; fallo: number }[];
  aceptados: { enlaces: { product_id: string; equipo_norm: string }[]; intentos: string[]; equipos: string[] };
  /** Foto (URL) y mayorista de cada control. Una web vieja no lo manda. */
  productos: { id: string; imagen: string | null; mayorista: number }[];
  habilitado: boolean;
}
export interface Sentencia { sql: string; params: unknown[] }

const esTexto = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const esEntero = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const lista = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});

/** Valida lo mínimo de la respuesta; filas raras se ignoran, una respuesta que no es objeto devuelve null. */
export function leerRespuesta(v: unknown): RespuestaControles | null {
  if (!v || typeof v !== 'object') return null;
  const r = obj(v);
  const ac = obj(r.aceptados);
  return {
    equipos: lista(r.equipos).map(obj)
      .filter((e) => esTexto(e.nombre) && esTexto(e.nombre_norm))
      .map((e) => ({ nombre: e.nombre as string, nombre_norm: e.nombre_norm as string, marca: typeof e.marca === 'string' ? e.marca : '' })),
    enlaces: lista(r.enlaces).map(obj)
      .filter((l) => esTexto(l.product_id) && esTexto(l.equipo_norm) && esEntero(l.sirvio) && esEntero(l.fallo))
      .map((l) => ({ product_id: l.product_id as string, equipo_norm: l.equipo_norm as string, sirvio: l.sirvio as number, fallo: l.fallo as number })),
    aceptados: {
      enlaces: lista(ac.enlaces).map(obj).filter((l) => esTexto(l.product_id) && esTexto(l.equipo_norm))
        .map((l) => ({ product_id: l.product_id as string, equipo_norm: l.equipo_norm as string })),
      intentos: lista(ac.intentos).filter(esTexto),
      equipos: lista(ac.equipos).filter(esTexto),
    },
    productos: lista(r.productos).map(obj)
      .filter((p) => esTexto(p.id))
      .map((p) => ({
        id: p.id as string,
        imagen: esTexto(p.imagen) ? p.imagen : null,
        mayorista: esEntero(p.mayorista) ? p.mayorista : 0,
      })),
    habilitado: r.habilitado === true,
  };
}

/**
 * Cómo la caja aplica lo que contestó la web (una transacción):
 *  1. equipos nuevos de la web → se crean;  2. los que la caja mandó → confirmados.
 *  3. los enlaces ya confirmados se marcan "por revisar" (2); los que trae la web se
 *     reescriben con su contador y vuelven a 0; los que quedaron en 2 ya no existen
 *     en la web (los borraron allá) y se quitan. Los pendientes (1) no se tocan.
 *  4. intentos confirmados;  5. foto y mayorista de cada control;  6. si el módulo está activo para la empresa.
 */
export function construirSentenciasRespuesta(r: RespuestaControles, nuevoId: () => string = newId): Sentencia[] {
  const s: Sentencia[] = [];
  for (const e of r.equipos) {
    s.push({
      sql: 'INSERT OR IGNORE INTO equipos_control (id, nombre, nombre_norm, marca, pendiente) VALUES (?, ?, ?, ?, 0)',
      params: [nuevoId(), e.nombre, e.nombre_norm, e.marca],
    });
  }
  for (const n of r.aceptados.equipos) {
    s.push({ sql: 'UPDATE equipos_control SET pendiente = 0 WHERE nombre_norm = ?', params: [n] });
  }
  s.push({ sql: 'UPDATE control_equipo SET pendiente = 2 WHERE pendiente = 0', params: [] });
  for (const l of r.enlaces) {
    s.push({
      sql:
        'INSERT INTO control_equipo (product_id, equipo_id, base_sirvio, base_fallo, pendiente) ' +
        'SELECT ?, e.id, ?, ?, 0 FROM equipos_control e WHERE e.nombre_norm = ? ' +
        'AND EXISTS (SELECT 1 FROM products p WHERE p.id = ?) ' +
        'ON CONFLICT (product_id, equipo_id) DO UPDATE SET base_sirvio = excluded.base_sirvio, ' +
        'base_fallo = excluded.base_fallo, pendiente = 0',
      params: [l.product_id, l.sirvio, l.fallo, l.equipo_norm, l.product_id],
    });
  }
  s.push({ sql: 'DELETE FROM control_equipo WHERE pendiente = 2', params: [] });
  for (const id of r.aceptados.intentos) {
    s.push({ sql: 'UPDATE control_intentos SET synced = 1 WHERE id = ?', params: [id] });
  }
  for (const p of r.productos) {
    s.push({
      sql:
        'INSERT INTO control_producto (product_id, imagen_url, mayorista) ' +
        'SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM products WHERE id = ?) ' +
        'ON CONFLICT (product_id) DO UPDATE SET imagen_url = excluded.imagen_url, mayorista = excluded.mayorista, ' +
        'imagen_data = CASE WHEN excluded.imagen_url IS NULL THEN NULL ELSE imagen_data END',
      params: [p.id, p.imagen, p.mayorista, p.id],
    });
  }
  s.push({ sql: 'UPDATE cloud_link SET controles_activo = ? WHERE id = 1', params: [r.habilitado ? 1 : 0] });
  return s;
}

/** Solo se descargan fotos del bucket de fotos de producto de la web (nunca un enlace cualquiera). */
export const PREFIJO_FOTOS = 'https://krvdgasbhvchdnjccyer.supabase.co/storage/v1/object/public/product-images/';
export const fotoPermitida = (url: string): boolean => url.startsWith(PREFIJO_FOTOS);
