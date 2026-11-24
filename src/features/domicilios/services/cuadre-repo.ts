// PRP-033 · Fase 1: cuadre por domiciliario y lo que los domicilios le aportan
// al arqueo de la caja.
//
// CÓMO CUADRA LA BASE CON EL ARQUEO (al peso):
//   - La base para el cambio SALE del cajón al despachar: el arqueo la resta el
//     día en que salió (`salio_at`), esté o no cuadrada.
//   - Al cuadrar, el domiciliario entrega base + efectivo cobrado − su pago
//     (externos): el arqueo suma lo ENTREGADO (lo que contó el cajero) el día del cuadre.
//   - Las ventas en efectivo de domicilio NO suman como "ventas en efectivo" del
//     cajón (esa plata está en la calle): entra solo con el cuadre.
//   Domicilios en el arqueo de hoy = Σ entregado en cuadres de hoy − Σ bases que salieron hoy.
//   Salió y se cuadró hoy: −B + (B + cobrado − pago) = cobrado − pago. Salió hoy y
//   sigue en la calle: −B (el cajón tiene B menos). Salió ayer 11:50 p. m. y se
//   cuadra hoy: + todo lo entregado (la base de hoy se contó de nuevo al abrir).
import { and, gte, isNotNull } from 'drizzle-orm';
import { getDb, ejecutarTransaccion } from '@/db';
import { cuadresDomiciliario, domicilios } from '@/db/schema';
import { newId } from '@/shared/lib/id';
import { calcularCuadre, validarPesos, type Cuadre } from '../lib/domicilios';
import { listarDomicilios, type Domicilio } from './domicilios-repo';
import { sqlCuadrar } from './domicilios-sql';

export interface PorCuadrar {
  domiciliarioId: string;
  domiciliarioNombre: string;
  /** Liquidados y anulados sin cuadrar: lo que entra a este cuadre. */
  domicilios: Domicilio[];
  cuadre: Cuadre;
  /** Todavía en la calle o sin liquidar: no entran hasta que terminen. */
  pendientes: number;
}

const terminado = (d: Domicilio) => d.estado === 'liquidado' || d.estado === 'anulado';

/** Lo que cada domiciliario tiene por cuadrar. */
export async function porCuadrar(): Promise<PorCuadrar[]> {
  const vivos = (await listarDomicilios()).filter((d) => d.domiciliarioId && d.salioAt);
  const grupos = new Map<string, Domicilio[]>();
  for (const d of vivos) grupos.set(d.domiciliarioId!, [...(grupos.get(d.domiciliarioId!) ?? []), d]);
  return [...grupos.entries()].map(([id, ds]) => {
    const listos = ds.filter(terminado);
    return {
      domiciliarioId: id,
      domiciliarioNombre: ds[0].domiciliarioNombre ?? 'Domiciliario',
      domicilios: listos,
      cuadre: calcularCuadre(listos),
      pendientes: ds.length - listos.length,
    };
  });
}

/**
 * Cierra el cuadre de un domiciliario con lo que contó el cajero. Toma la foto
 * de lo esperado y amarra los domicilios en UNA transacción (dos cuadres a la
 * vez: uno gana). Devuelve la diferencia (entregado − esperado).
 */
export async function cuadrarDomiciliario(
  domiciliarioId: string,
  efectivoEntregado: number,
  cerradoPor: string | null
): Promise<number> {
  if (!Number.isFinite(efectivoEntregado)) throw new Error('Escribe cuánto efectivo entregó.');
  validarPesos(Math.abs(efectivoEntregado), 'El efectivo entregado');
  const grupo = (await porCuadrar()).find((g) => g.domiciliarioId === domiciliarioId);
  if (!grupo || grupo.domicilios.length === 0) {
    throw new Error('Este domiciliario no tiene domicilios terminados por cuadrar (liquídalos o anúlalos primero).');
  }
  const c = grupo.cuadre;
  const id = newId();
  try {
    await ejecutarTransaccion(sqlCuadrar({
      id, domiciliarioId, domicilioIds: grupo.domicilios.map((d) => d.id), base: c.base,
      efectivoCobrado: c.efectivoCobrado, pagoDomiciliario: c.pagoDomiciliario, efectivoEsperado: c.efectivoEsperado,
      efectivoEntregado, transferencias: c.transferencias, transferenciasSinConfirmar: c.transferenciasSinConfirmar,
      cerradoPor,
    }, Date.now()));
  } catch (e) {
    if (/NOT NULL constraint failed: cuadres_domiciliario\.domicilios/.test(String(e))) {
      throw new Error('Esos domicilios cambiaron mientras cuadrabas (¿otro cuadre?). Revisa y cuadra de nuevo.');
    }
    throw e;
  }
  return efectivoEntregado - c.efectivoEsperado;
}

/** Lo que los domicilios movieron en el cajón desde `inicio` (ver arriba). */
export interface DomiciliosEnCaja {
  cuadres: { fecha: Date; entregado: number }[];
  bases: { fecha: Date; base: number }[];
}

export async function domiciliosEnCaja(inicio: Date): Promise<DomiciliosEnCaja> {
  const db = getDb();
  const [cuadres, salidas] = await Promise.all([
    db.select({ fecha: cuadresDomiciliario.createdAt, entregado: cuadresDomiciliario.efectivoEntregado })
      .from(cuadresDomiciliario).where(gte(cuadresDomiciliario.createdAt, inicio)),
    db.select({ fecha: domicilios.salioAt, base: domicilios.baseCambio })
      .from(domicilios).where(and(isNotNull(domicilios.salioAt), gte(domicilios.salioAt, inicio))),
  ]);
  return { cuadres, bases: salidas.flatMap((s) => (s.fecha && s.base > 0 ? [{ fecha: s.fecha, base: s.base }] : [])) };
}
