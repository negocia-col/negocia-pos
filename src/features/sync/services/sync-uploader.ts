import { and, eq, inArray, sql } from 'drizzle-orm';
import { fetch } from '@tauri-apps/plugin-http';
import { getDb, ejecutarTransaccion, type QueryConstruible } from '@/db';
import { syncOutbox } from '@/db/schema';
import {
  WEB_BASE_URL,
  obtenerCredencial,
  marcarUltimaSync,
  obtenerCajaId,
  obtenerSerie,
  guardarSerie,
} from './link-repo';
import { contarPendientes, recolectarPendientes, TABLAS_SYNC, type LotePendiente } from './sync-collector';
import { armarTandas, partir, TOPE_FILAS } from '../lib/tandas';
import {
  arranqueHecho,
  cerrarArranque,
  confirmarMovimientos,
  congelarArranque,
  recolectarMovimientos,
  rescatarMovimientosAusentes,
  restoSinSubir,
  type RestoSinSubir,
  type FotoArranque,
  type MovimientoSubida,
  type RespuestaArranque,
  type RespuestaMovimientos,
} from './sync-movimientos';
import { procesarAbonosRechazados, type AbonoRechazado } from './sync-rescate-fiados';
import { guardarErrorSync, borrarErrorSync, MENSAJE_NO_CONECTADA } from '../lib/estado-sync';
import { bajarCambios, BajadaNoDisponible } from './sync-bajada';
import { sincronizarControles } from '@/features/controles/services/sync-controles';
import { bajarFotosProductos } from '@/features/ventas/services/fotos-productos';
import { SinConexion } from '../lib/sin-conexion';
import type { ProgresoSync } from '../lib/politica-sync';

export interface ResultadoSync {
  subidos: number;
  sinPendientes: boolean;
  /** Fase 4: cambios recibidos de la web (catálogo, stock, borrados). */
  bajados: number;
  /** Lo que sigue sin subir al terminar (pendiente de verdad, no solo "lo de esta vuelta"). */
  quedan: RestoSinSubir & { pendientes: number };
  /** Fase 5: quedó más por bajar de la web (otra vuelta de inmediato). */
  hayMas: boolean;
}

/**
 * Fase 5: el motor automático escucha el avance (para "Subiendo 340 de 1.200")
 * y, entre tanda y tanda, le devuelve el control a la pantalla (`ceder`) para
 * que un computador lento no se congele ni estorbe un cobro.
 */
export interface OpcionesSync {
  alAvanzar?: (p: ProgresoSync) => void;
  ceder?: () => Promise<void>;
}

/** Avance de la subida de esta sincronización. */
interface Avance {
  op: OpcionesSync;
  hechos: number;
  total: number;
}

function avanzar(av: Avance, filas: number): void {
  av.hechos += filas;
  av.total = Math.max(av.total, av.hechos);
  av.op.alAvanzar?.({ fase: 'subiendo', hechos: av.hechos, total: av.total });
}

const ceder = (av: Avance): Promise<void> => av.op.ceder?.() ?? Promise.resolve();

type Confirmados = Record<string, string[]>;

/** Lo que responde la web a cada envío. `serie` la manda desde PRP-029. */
interface RespuestaTanda {
  ok: Confirmados;
  serie: string | null;
  /** Fase 3: qué pasó con los movimientos de stock de la tanda. */
  movimientos: RespuestaMovimientos | null;
  /** Fase 3: resultado del arranque, si la tanda lo llevaba. */
  arranque: RespuestaArranque | null;
  /** Fase 7: abonos que la web no guardó (p. ej. su fiado ya no existe allá). */
  abonosRechazados: AbonoRechazado[];
}

/** Lo que va en un envío, además del lote de siempre. */
interface Envio {
  lote: Partial<LotePendiente> & { stockMovements?: MovimientoSubida[] };
  arranque?: FotoArranque;
}

const lista = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);

function leerMovimientos(v: unknown): RespuestaMovimientos | null {
  if (!v || typeof v !== 'object') return null;
  const m = v as Record<string, unknown>;
  const rechazados = Array.isArray(m.rechazados)
    ? m.rechazados.flatMap((r) => {
        const x = r as { id?: unknown; razon?: unknown };
        return typeof x?.id === 'string' ? [{ id: x.id, razon: String(x.razon ?? 'rechazado') }] : [];
      })
    : [];
  return { aplicados: lista(m.aplicados), ya_estaban: lista(m.ya_estaban), rechazados };
}

function leerAbonosRechazados(v: unknown): AbonoRechazado[] {
  const lista = (v as { credit_payments?: unknown } | null | undefined)?.credit_payments;
  if (!Array.isArray(lista)) return [];
  return lista.flatMap((r) => {
    const x = r as { id?: unknown; razon?: unknown };
    return typeof x?.id === 'string' ? [{ id: x.id, razon: String(x.razon ?? 'rechazado') }] : [];
  });
}

function leerArranque(v: unknown): RespuestaArranque | null {
  if (!v || typeof v !== 'object') return null;
  const a = v as Record<string, unknown>;
  if (a.estado !== 'aplicado' && a.estado !== 'ya_estaba' && a.estado !== 'otro_arranque') return null;
  return { estado: a.estado, faltantes: lista(a.faltantes) };
}

/**
 * Marca como subido (synced=1) lo que el servidor confirmó, en una transacción.
 * Solo pasa a 1 la fila que SIGUE en 2 ("subiendo"): si se editó mientras
 * viajaba, la app la devolvió a 0 y se queda pendiente para la próxima subida.
 */
async function confirmarSubidos(ok: Confirmados): Promise<void> {
  const db = getDb();
  const queries: QueryConstruible[] = [];
  for (const { clave, tabla } of TABLAS_SYNC) {
    for (const ids of partir(ok[clave] ?? [])) {
      queries.push(
        db
          .update(tabla)
          .set({ synced: true })
          .where(and(inArray(tabla.id, ids), sql`${tabla.synced} = 2`))
      );
    }
  }
  // Lápidas confirmadas: el payload del outbox es el id de la fila borrada.
  for (const ids of partir(ok.deletions ?? [])) {
    queries.push(
      db
        .update(syncOutbox)
        .set({ sincronizado: true })
        .where(and(eq(syncOutbox.operacion, 'delete'), inArray(syncOutbox.payload, ids)))
    );
  }
  if (queries.length) await ejecutarTransaccion(queries);
}

/** Un POST con una tanda (y, una sola vez, la foto del arranque). */
async function enviarTanda(token: string, cajaId: string, envio: Envio): Promise<RespuestaTanda> {
  let resp: Response;
  try {
    resp = await fetch(`${WEB_BASE_URL}/api/sync/ingest`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      // stock_por_movimientos: esta caja sube su stock como movimientos; la
      // web ya no debe escribir el total que trae cada producto.
      // catalogo_lww (fase 4): cada fila del catálogo lleva su marca y la web
      // solo la acepta si es más reciente que la suya.
      body: JSON.stringify({
        ...envio, caja_id: cajaId, stock_por_movimientos: true, catalogo_lww: true, fiados_por_abonos: true,
      }),
    });
  } catch {
    // Sin internet o cortado a mitad: lo enviado es idempotente (upsert por id
    // y movimientos por id), así que se reintenta entero en el próximo ciclo.
    throw new SinConexion();
  }
  const data = (await resp.json().catch(() => ({}))) as {
    error?: string;
    ok?: Confirmados;
    serie?: string | null;
    movimientos?: unknown;
    arranque?: unknown;
    rechazados?: unknown;
  };
  if (!resp.ok) {
    throw new Error(
      data.error ??
        (resp.status === 413
          ? 'El envío es demasiado grande para la nube.'
          : 'No se pudo subir la información.')
    );
  }
  return {
    ok: data.ok ?? {},
    serie: typeof data.serie === 'string' && data.serie ? data.serie : null,
    movimientos: leerMovimientos(data.movimientos),
    arranque: leerArranque(data.arranque),
    abonosRechazados: leerAbonosRechazados(data.rechazados),
  };
}

/**
 * Arranque (una vez por vínculo): manda la foto congelada del stock. Si la web
 * no confirma, lanza: los movimientos esperan (subirlos sin arranque los
 * sumaría sobre un stock que no cuadra) y se reintenta en la próxima subida
 * con la MISMA foto.
 */
async function hacerArranque(token: string, cajaId: string): Promise<void> {
  const foto = await congelarArranque();
  const r = await enviarTanda(token, cajaId, { lote: {}, arranque: foto });
  if (!r.arranque) {
    throw new Error('La nube aún no recibe el inventario por movimientos. Intenta más tarde.');
  }
  await cerrarArranque(foto, r.arranque);
}

/** Sube los movimientos pendientes por tandas. Devuelve cuántos quedaron confirmados. */
async function subirMovimientos(token: string, cajaId: string, av: Avance): Promise<number> {
  const movs = await recolectarMovimientos();
  let subidos = 0;
  for (const bloque of partir(movs, TOPE_FILAS)) {
    await ceder(av);
    const r = await enviarTanda(token, cajaId, { lote: { stockMovements: bloque } });
    if (!r.movimientos) {
      throw new Error('La nube aún no recibe el inventario por movimientos. Intenta más tarde.');
    }
    await confirmarMovimientos(r.movimientos);
    subidos += r.movimientos.aplicados.length + r.movimientos.ya_estaban.length;
    avanzar(av, bloque.length);
  }
  return subidos;
}

/**
 * La caja vinculada antes de PRP-029 no conoce su serie: la aprende de la
 * respuesta de la web. Desde ahí imprime C1-000123 en vez de No. 000123.
 */
async function aprenderSerie(serie: string | null, actual: string | null): Promise<string | null> {
  if (serie && serie !== actual) {
    await guardarSerie(serie);
    return serie;
  }
  return actual;
}

/** Sube lo pendiente de las tablas (todo menos stock) por tandas. */
async function subirPendientes(
  token: string,
  cajaId: string,
  serieActual: string | null,
  av: Avance,
  /** false = el conteo dijo que no hay nada: no se recolecta (casi gratis). */
  revisar: boolean = true
): Promise<{ total: number; subidos: number; serie: string | null; rescatados: number }> {
  let serie = serieActual;
  const { lote, total } = revisar ? await recolectarPendientes() : { lote: null, total: 0 };
  let subidos = 0;
  let rescatados = 0;
  if (lote && total > 0) {
    // Varios envíos pequeños en orden de dependencias. Tras CADA envío
    // confirmado se marca lo subido: si uno posterior falla, el avance no se pierde.
    for (const tanda of armarTandas(lote, TOPE_FILAS)) {
      await ceder(av);
      const r = await enviarTanda(token, cajaId, { lote: tanda.lote });
      await confirmarSubidos(r.ok);
      // Abonos cuyo fiado ya no está en la web: el fiado vuelve a subir (otra pasada).
      rescatados += await procesarAbonosRechazados(r.abonosRechazados);
      serie = await aprenderSerie(r.serie, serie);
      subidos += Object.values(r.ok).reduce((a, l) => a + (l?.length ?? 0), 0);
      avanzar(av, tanda.filas);
    }
  } else if (!serie) {
    // Nada que subir pero la caja no sabe su serie: un envío vacío se la trae.
    const r = await enviarTanda(token, cajaId, { lote: {} });
    serie = await aprenderSerie(r.serie, serie);
  }
  return { total, subidos, serie, rescatados };
}

async function ejecutarSincronizacion(op: OpcionesSync): Promise<ResultadoSync> {
  const cred = await obtenerCredencial();
  // Caja sin conectar: no es una falla de subida, no deja aviso.
  if (!cred) throw new Error(MENSAJE_NO_CONECTADA);

  try {
    const cajaId = await obtenerCajaId();
    let serie = await obtenerSerie();
    // Movimientos que la web rechazó por "producto no encontrado": se reactivan
    // (una vez) y su producto vuelve a subir antes que ellos.
    await rescatarMovimientosAusentes();
    // Cuánto hay por subir (COUNT, sin cargar filas): base del porcentaje.
    const av: Avance = { op, hechos: 0, total: await contarPendientes() };
    if (av.total > 0) op.alAvanzar?.({ fase: 'subiendo', hechos: 0, total: av.total });
    const primera = await subirPendientes(cred.serviceToken, cajaId, serie, av, av.total > 0 || !serie);
    serie = primera.serie;
    let total = primera.total;
    let subidos = primera.subidos;
    // Fiados que la web perdió: suben ahora (antes que sus abonos) y el abono se
    // reintenta en esta misma sincronización. Una sola pasada extra; el tope de
    // intentos por abono evita el bucle.
    if (primera.rescatados > 0) {
      av.total = av.hechos + (await contarPendientes());
      const rescate = await subirPendientes(cred.serviceToken, cajaId, serie, av);
      serie = rescate.serie;
      total += rescate.total;
      subidos += rescate.subidos;
    }
    // Orden de la primera subida: lo pendiente de antes (arriba) → arranque →
    // movimientos posteriores. Los productos ya existen en la web cuando llegan
    // sus movimientos.
    if (!(await arranqueHecho())) {
      await hacerArranque(cred.serviceToken, cajaId);
      // Los movimientos que entraron en la foto ya no viajan: el total cambia.
      av.total = av.hechos + (await contarPendientes());
      // El arranque puede devolver productos que la web perdió: se suben otra
      // vez ANTES de los movimientos que los necesitan.
      const otra = await subirPendientes(cred.serviceToken, cajaId, serie, av);
      total += otra.total;
      subidos += otra.subidos;
    }
    const movimientos = await subirMovimientos(cred.serviceToken, cajaId, av);
    subidos += movimientos;
    // Después de subir, BAJAR lo que cambió en la web (fase 4). Va después: la
    // web ya tiene lo de la caja y la bajada no le devuelve sus propios cambios.
    const bajada = await bajar(cred.serviceToken, op);
    // PRP-034: controles remoto (un paso aparte; si falla no daña la sincronización de ventas).
    await sincronizarControles(cred.serviceToken);
    // Miniaturas del carrito: baja unas pocas por vuelta; nunca rompe la sincronización.
    await bajarFotosProductos();
    // Fase 5: "última sincronización exitosa", aunque no hubiera nada nuevo
    // (es lo que dice "Al día hace 3 min").
    await marcarUltimaSync(new Date());
    borrarErrorSync();
    const resto = await restoSinSubir();
    const pendientes = await contarPendientes();
    const sinPendientes = total === 0 && movimientos === 0 && pendientes === 0 && resto.detenidos === 0;
    return {
      subidos,
      sinPendientes,
      bajados: bajada.recibidos,
      quedan: { ...resto, pendientes },
      hayMas: bajada.pendiente,
    };
  } catch (e) {
    // Sin internet no es una falla que avisar: el motor reintenta solo.
    if (!(e instanceof SinConexion)) guardarErrorSync(e instanceof Error ? e.message : String(e));
    throw e;
  }
}

/** Baja los cambios de la web. Una web sin la bajada todavía no es un error. */
async function bajar(token: string, op: OpcionesSync): Promise<{ recibidos: number; pendiente: boolean }> {
  try {
    const r = await bajarCambios(token, op);
    if (r.formasEnConflicto.length) {
      console.warn('[sync] formas de cobro de la web con nombre repetido en la caja:', r.formasEnConflicto);
    }
    return r;
  } catch (e) {
    if (e instanceof BajadaNoDisponible) return { recibidos: 0, pendiente: false };
    throw e;
  }
}

/** Sincronización en curso (candado de módulo). */
let enCurso: Promise<ResultadoSync> | null = null;

/**
 * Sube a la nube lo pendiente. One-way. Se manda por tandas pequeñas (≤300
 * filas, ventas junto a sus líneas) y el POS marca synced=1 SOLO de los ids que
 * el servidor confirmó en cada tanda — así lo que el servidor aún no sepa
 * traducir se reintenta luego. Idempotente: el servidor hace upsert por id.
 * Si ya hay una sincronización corriendo (la automática o el botón), devuelve
 * esa misma promesa en vez de lanzar otra. Lanza Errores legibles que la UI
 * muestra; el último fallo queda guardado para avisar si la nube se atrasa.
 */
export function sincronizar(op: OpcionesSync = {}): Promise<ResultadoSync> {
  if (enCurso) return enCurso;
  const actual = ejecutarSincronizacion(op).finally(() => {
    enCurso = null;
  });
  enCurso = actual;
  return actual;
}
