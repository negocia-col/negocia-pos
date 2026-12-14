/**
 * PRP-032 · Fase 5b: EL CRUCE de un pago recibido con su venta. Funciones puras
 * (sin base ni red): las prueba cruce-pagos.test.ts.
 *
 * Regla conservadora: un pago queda asignado SOLO cuando hay exactamente UNA
 * cosa que pudo pagar y esa cosa solo pudo ser pagada por ESE pago:
 *   - una venta con SALDO (lo que pagó el cliente: total + propina + valor del
 *     domicilio, menos los pagos ya asignados), cobrada con la forma de cobro
 *     del pago, por un monto EXACTO igual al saldo, de los últimos 15 min
 *     contados desde la venta o desde su último abono (lo más reciente), y a no
 *     más de 15 min de cuando llegó la plata; o
 *     (una venta puede tener VARIOS pagos: abono + resto. Un pago menor o mayor
 *     que el saldo nunca se asigna solo: lo decide el cajero en la bandeja); o
 *   - un domicilio vivo (sin liquidar) por transferencia, sin pago, por el monto
 *     exacto (platos + domicilio), con la misma forma de cobro (o sin escoger).
 * Cualquier duda (dos candidatas, dos pagos iguales, monto distinto, nada) →
 * el pago queda en la bandeja y decide el cajero. Es preferible asignar uno a
 * mano que confirmar la venta equivocada.
 *
 * Corre en las dos direcciones con la MISMA función: cuando baja un pago y
 * cuando se registra una venta.
 */

/** Ventana de "venta reciente". */
export const VENTANA_VENTA_MS = 15 * 60_000;
/** Un domicilio puede tardar en salir y entregarse: se mira hasta 3 h atrás. */
export const VENTANA_DOMICILIO_MS = 3 * 60 * 60_000;
/** Holgura por un reloj del computador un poco adelantado o atrasado. */
const HOLGURA_RELOJ_MS = 60_000;

export interface PagoPendiente {
  id: string;
  monto: number;
  /** La forma de cobro de la caja a la que llegó. null = la web no supo: nunca se cruza solo. */
  formaPosId: string | null;
  /** ms */
  recibidoEn: number;
  /** Quién lo mandó (como lo escribe el banco). Sirve para juntar pagos en partes. */
  remitente?: string | null;
}

export interface VentaCandidata {
  id: string;
  /** Lo que pagó el cliente: total + propina + valor del domicilio. */
  monto: number;
  formaPosId: string | null;
  /** ms */
  fecha: number;
  /** Suma de los pagos ya asignados (abonos). 0 / ausente = ninguno. */
  pagado?: number;
  /** Cuándo llegó el último abono asignado (ms). */
  ultimoAbono?: number | null;
  /** PRP-032 (0029): null = venta normal; 'esperando' | 'confirmada' (las anuladas no llegan aquí). */
  estadoPago?: string | null;
}

/** Lo que le falta a la venta. Negativo = pagó de más. */
export function saldoDe(v: Pick<VentaCandidata, 'monto' | 'pagado'>): number {
  return Math.round((v.monto - (v.pagado ?? 0)) * 100) / 100;
}

/** Desde cuándo cuenta la ventana: la venta o su último abono, lo más reciente. */
export function referenciaDe(v: Pick<VentaCandidata, 'fecha' | 'ultimoAbono'>): number {
  return Math.max(v.fecha, v.ultimoAbono ?? 0);
}

export interface DomicilioCandidato {
  id: string;
  /** Platos + valor del domicilio. */
  monto: number;
  /** null = el cajero aún no escogió qué cuenta. */
  formaPosId: string | null;
  /** ms */
  creadoEn: number;
}

export type Destino = { tipo: 'venta'; id: string } | { tipo: 'domicilio'; id: string };

export interface Cruce {
  pagoId: string;
  destino: Destino;
}

/** Pesos exactos (al centavo, para no caer en errores de coma flotante). */
export function mismoMonto(a: number, b: number): boolean {
  return Math.round(a * 100) === Math.round(b * 100);
}

/** Lo que pagó el cliente por una venta (la propina y el domicilio van fuera del total). */
export function montoDeVenta(v: { total: number; propina?: number | null; valorDomicilio?: number | null }): number {
  return v.total + (v.propina ?? 0) + (v.valorDomicilio ?? 0);
}

export function ventaSirve(p: PagoPendiente, v: VentaCandidata, ahora: number): boolean {
  const desde = referenciaDe(v);
  return (
    p.formaPosId !== null &&
    v.formaPosId === p.formaPosId &&
    saldoDe(v) > 0 &&
    mismoMonto(p.monto, saldoDe(v)) &&
    desde >= ahora - VENTANA_VENTA_MS &&
    v.fecha <= ahora + HOLGURA_RELOJ_MS &&
    Math.abs(p.recibidoEn - desde) <= VENTANA_VENTA_MS
  );
}

export function domicilioSirve(p: PagoPendiente, d: DomicilioCandidato, ahora: number): boolean {
  return (
    p.formaPosId !== null &&
    (d.formaPosId === null || d.formaPosId === p.formaPosId) &&
    mismoMonto(p.monto, d.monto) &&
    d.creadoEn >= ahora - VENTANA_DOMICILIO_MS &&
    // Una plata que llegó mucho antes de tomar el pedido no es de ese pedido.
    p.recibidoEn >= d.creadoEn - VENTANA_VENTA_MS
  );
}

/** "YOJHAN  Gonzalo Castro Sánchez" → "yojhan gonzalo castro sanchez". Vacío = no se sabe quién. */
export function mismoRemitente(r: string | null | undefined): string {
  return (r ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().replace(/\s+/g, ' ').toLowerCase();
}

export interface CruceEnPartes {
  pagoIds: string[];
  ventaId: string;
}

/**
 * Una venta pagada EN PARTES por la misma persona (p. ej. $700 y luego $300 por
 * una venta de $1.000). Igual que en la web (negocia · pagos-web/lib/cruce-pagos.ts).
 * Se asigna sola SOLO si:
 *  - ningún pago suelto la completa (eso lo resuelve `cruzar`);
 *  - los pagos sin asignar de ESA persona (mismo nombre del banco, misma forma
 *    de cobro) dentro de la ventana de la venta son 2 o más y suman EXACTO su saldo;
 *  - ninguna otra persona la completa, y ninguno de esos pagos completa otra venta.
 * Se juntan TODOS los pagos de esa persona en la ventana, no "los que sumen":
 * nunca se escoge una combinación al azar. Los domicilios no entran.
 */
export function cruzarEnPartes(pagos: PagoPendiente[], ventas: VentaCandidata[], ahora: number): CruceEnPartes[] {
  const candidatos: { venta: VentaCandidata; grupo: PagoPendiente[] }[] = [];
  for (const v of ventas) {
    const desde = referenciaDe(v);
    if (v.formaPosId === null || saldoDe(v) <= 0 || desde < ahora - VENTANA_VENTA_MS || v.fecha > ahora + HOLGURA_RELOJ_MS) continue;
    if (pagos.some((p) => ventaSirve(p, v, ahora))) continue;
    const porPersona = new Map<string, PagoPendiente[]>();
    for (const p of pagos) {
      const quien = mismoRemitente(p.remitente);
      if (!quien || p.formaPosId !== v.formaPosId || Math.abs(p.recibidoEn - desde) > VENTANA_VENTA_MS) continue;
      porPersona.set(quien, [...(porPersona.get(quien) ?? []), p]);
    }
    const completan = [...porPersona.values()].filter((g) =>
      g.length >= 2 && mismoMonto(g.reduce((a, p) => a + p.monto, 0), saldoDe(v)));
    if (completan.length === 1) candidatos.push({ venta: v, grupo: completan[0] });
  }
  const veces = new Map<string, number>();
  for (const c of candidatos) for (const p of c.grupo) veces.set(p.id, (veces.get(p.id) ?? 0) + 1);
  return candidatos
    .filter((c) => c.grupo.every((p) => veces.get(p.id) === 1))
    .map((c) => ({ pagoIds: c.grupo.map((p) => p.id), ventaId: c.venta.id }));
}

/**
 * Los pares pago ↔ venta/domicilio que se pueden confirmar solos. Un par sale
 * solo si es ÚNICO en las dos direcciones.
 */
export function cruzar(
  pagos: PagoPendiente[],
  ventas: VentaCandidata[],
  domicilios: DomicilioCandidato[],
  ahora: number
): Cruce[] {
  const destinos: { destino: Destino; sirve: (p: PagoPendiente) => boolean }[] = [
    ...ventas.map((v) => ({ destino: { tipo: 'venta' as const, id: v.id }, sirve: (p: PagoPendiente) => ventaSirve(p, v, ahora) })),
    ...domicilios.map((d) => ({
      destino: { tipo: 'domicilio' as const, id: d.id },
      sirve: (p: PagoPendiente) => domicilioSirve(p, d, ahora),
    })),
  ];
  const cruces: Cruce[] = [];
  for (const p of pagos) {
    const candidatos = destinos.filter((x) => x.sirve(p));
    if (candidatos.length !== 1) continue;
    const [unico] = candidatos;
    if (pagos.filter((q) => unico.sirve(q)).length !== 1) continue;
    cruces.push({ pagoId: p.id, destino: unico.destino });
  }
  return cruces;
}

export interface VentaParaAsignar extends VentaCandidata {
  /** Misma forma de cobro y mismo monto. */
  coincide: boolean;
}

/**
 * La lista que ve el cajero al asignar a mano: primero las que coinciden en
 * forma y monto, luego las del mismo monto, luego las más cercanas en hora.
 */
export function sugerirVentas(p: PagoPendiente, ventas: VentaCandidata[]): VentaParaAsignar[] {
  // "Mismo monto" = el pago cubre justo lo que le falta a la venta (su saldo).
  const puntaje = (v: VentaCandidata) =>
    (mismoMonto(saldoDe(v), p.monto) ? 2 : 0) + (p.formaPosId !== null && v.formaPosId === p.formaPosId ? 1 : 0);
  const lejania = (v: VentaCandidata) => Math.abs(referenciaDe(v) - p.recibidoEn);
  return ventas
    .map((v) => ({ ...v, coincide: puntaje(v) === 3 }))
    .sort((a, b) => puntaje(b) - puntaje(a) || lejania(a) - lejania(b));
}

const PALABRAS_MENORES = new Set(['de', 'del', 'la', 'las', 'los', 'y']);

/**
 * "YOJHAN GONZALO CASTRO SANCHEZ" → "Yojhan Castro" (primer nombre y primer
 * apellido, como se nombra a alguien en Colombia). Con 3 palabras no se sabe
 * si son 2 nombres o 2 apellidos: se dejan las 2 primeras.
 */
export function nombreCorto(remitente: string | null): string {
  const partes = (remitente ?? '').trim().split(/\s+/).filter((x) => x && !PALABRAS_MENORES.has(x.toLowerCase()));
  if (partes.length === 0) return '';
  const elegidas = partes.length >= 4 ? [partes[0], partes[2]] : partes.slice(0, 2);
  return elegidas.map((x) => x.charAt(0).toUpperCase() + x.slice(1).toLowerCase()).join(' ');
}

/** Lo que dice la voz: "Recibiste 1000 pesos de Yojhan Castro". */
export function fraseDelAviso(monto: number, remitente: string | null): string {
  const quien = nombreCorto(remitente);
  const plata = `${Math.round(monto)} pesos`;
  return quien ? `Recibiste ${plata} de ${quien}` : `Recibiste ${plata}`;
}

/** Un pago tal como lo manda la web (GET /api/sync/pagos), ya validado. */
export interface PagoWeb {
  id: string;
  banco: string;
  fuente: string;
  referencia: string | null;
  monto: number;
  remitente: string | null;
  /** ms */
  recibidoEn: number;
  formaPosId: string | null;
  venta: string | null;
  asignadoPor: 'auto' | 'cajero' | null;
}

const texto = (v: unknown, max = 200): string | null =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;

/** Valida un pago de la web. Lo que no se entiende se descarta (no tumba la bajada). */
export function leerPagoWeb(v: unknown): PagoWeb | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const id = texto(o.id, 64);
  const monto = typeof o.monto === 'number' && Number.isFinite(o.monto) && o.monto > 0 ? o.monto : null;
  const recibidoEn = typeof o.recibido_en === 'string' ? Date.parse(o.recibido_en) : NaN;
  if (!id || monto === null || !Number.isFinite(recibidoEn)) return null;
  const venta = texto(o.venta, 64);
  return {
    id,
    banco: texto(o.banco, 40) ?? 'banco',
    fuente: texto(o.fuente, 40) ?? 'correo',
    referencia: texto(o.referencia, 80),
    monto,
    remitente: texto(o.remitente),
    recibidoEn,
    formaPosId: texto(o.forma_pos_id, 64),
    venta,
    asignadoPor: venta ? (o.asignado_por === 'auto' ? 'auto' : 'cajero') : null,
  };
}

/** La respuesta completa: pagos válidos y el cursor nuevo (si no viene, se conserva el anterior). */
export function leerRespuestaPagos(data: unknown, cursorAnterior: number): { pagos: PagoWeb[]; cursor: number } {
  const o = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const pagos = Array.isArray(o.pagos) ? o.pagos.map(leerPagoWeb).filter((p): p is PagoWeb => p !== null) : [];
  const c = o.cursor;
  const cursor = typeof c === 'number' && Number.isInteger(c) && c >= 0 ? c : cursorAnterior;
  return { pagos, cursor };
}
