import { esHoy as esDeHoy } from '@/shared/lib/fechas';
import { cuentaComoCobrada } from '@/features/pagos/lib/venta-esperando';

export interface VentaCaja {
  id: string;
  fecha: Date;
  metodoPago: string;
  total: number;
  /** PRP-030: propina voluntaria (fuera de total). Opcional: 0 si no viene. */
  propina?: number;
  /** PRP-033: 'domicilio' → su efectivo entra con el cuadre del domiciliario, no aquí. */
  canal?: string | null;
  /** PRP-033: valor del domicilio (fuera de total). Solo cuenta en lo pendiente de confirmar. */
  valorDomicilio?: number | null;
  /**
   * PRP-032 (0029): 'esperando' (o 'anulada') NO está cobrada: no entra al cajón.
   * Sale aparte como "pendiente de confirmar".
   */
  estadoPago?: string | null;
  /** 'otra_forma' = se esperaba transferencia y al final se cobró así: entra al cajón cuando se confirmó. */
  confirmadoPor?: string | null;
  confirmadoAt?: Date | null;
}

/** El día en que la plata de la venta entró al cajón: el de la venta, o el de "cobrar de otra forma". */
function fechaEnCaja(v: VentaCaja): Date {
  return v.confirmadoPor === 'otra_forma' && v.confirmadoAt ? v.confirmadoAt : v.fecha;
}

export interface AbonoCaja {
  fecha: Date;
  monto: number;
}

export interface GastoCaja {
  fecha: Date;
  monto: number;
}

export interface DevolucionCaja {
  saleId: string;
  productId: string;
  cantidad: number;
  fecha: Date;
}

export interface LineaCaja {
  saleId: string;
  productId: string;
  precioUnit: number;
}

export interface EntradaResumenCaja {
  /** Base efectiva de hoy (ya resuelta: ajuste del día o valor de siempre). */
  baseHoy: number;
  ventas: VentaCaja[];
  abonos: AbonoCaja[];
  gastos: GastoCaja[];
  devoluciones: DevolucionCaja[];
  lineas: LineaCaja[];
  /**
   * PRP-033: lo que movieron los domicilios en el cajón: lo entregado en cada
   * cuadre (entra) y la base para el cambio de cada despacho (sale).
   */
  domicilios?: { cuadres: { fecha: Date; entregado: number }[]; bases: { fecha: Date; base: number }[] };
  /** Momento que se considera "hoy". */
  hoy: Date;
}

export interface TotalesCaja {
  ventasEfectivoHoy: number;
  abonosEfectivoHoy: number;
  gastosHoy: number;
  devolucionesHoy: number;
  /** PRP-030: propinas cobradas hoy en efectivo. Están en el cajón, pero NO son ventas. */
  propinasEfectivoHoy: number;
  /** PRP-033: entregado en cuadres de hoy − bases que salieron hoy (puede ser negativo). */
  domiciliosHoy: number;
  efectivoEsperado: number;
  /** PRP-032 (0029): ventas esperando su transferencia (de cualquier día). No están en el esperado. */
  pendientesConfirmar: { cantidad: number; monto: number };
}

/**
 * Cuánto efectivo debería haber en el cajón:
 * base + ventas en efectivo + propinas en efectivo + abonos + domicilios − gastos − devoluciones de ventas en efectivo.
 * Transferencias y fiado nuevo no tocan el cajón. Una venta que espera su pago
 * (PRP-032) no cuenta: va en `pendientesConfirmar`. Las devoluciones valen el precio
 * de la línea original × cantidad.
 */
export function calcularEfectivoEsperado(e: EntradaResumenCaja): TotalesCaja {
  const esHoy = (f: Date) => esDeHoy(f, e.hoy);

  // PRP-033: un domicilio en efectivo no está en el cajón hasta que se cuadra.
  const enEfectivoHoy = e.ventas.filter((v) =>
    v.metodoPago === 'efectivo' && v.canal !== 'domicilio' && cuentaComoCobrada(v.estadoPago) && esHoy(fechaEnCaja(v)));
  const ventasEfectivoHoy = enEfectivoHoy.reduce((a, v) => a + v.total, 0);
  // PRP-030: la propina entra al cajón pero va en su propia línea (no es venta).
  const propinasEfectivoHoy = enEfectivoHoy.reduce((a, v) => a + (v.propina ?? 0), 0);
  // Los abonos de fiado se reciben en el mostrador (efectivo): suman al cajón.
  const abonosEfectivoHoy = e.abonos.filter((p) => esHoy(p.fecha)).reduce((a, p) => a + p.monto, 0);
  const gastosHoy = e.gastos.filter((g) => esHoy(g.fecha)).reduce((a, g) => a + g.monto, 0);

  // Devoluciones de ventas en EFECTIVO: esa plata sale del cajón. Las de fiado
  // bajan el saldo del crédito y las de transferencia no tocan el efectivo.
  // PRP-032: la devolución de una venta que nunca se cobró (anulada) no saca plata.
  const metodoPorVenta = new Map(e.ventas.map((v) => [v.id, cuentaComoCobrada(v.estadoPago) ? v.metodoPago : null]));
  const precioVenta = new Map(e.lineas.map((it) => [`${it.saleId}|${it.productId}`, it.precioUnit]));
  const devolucionesHoy = e.devoluciones
    .filter((d) => esHoy(d.fecha) && metodoPorVenta.get(d.saleId) === 'efectivo')
    .reduce((a, d) => a + (precioVenta.get(`${d.saleId}|${d.productId}`) ?? 0) * d.cantidad, 0);

  const domiciliosHoy =
    (e.domicilios?.cuadres ?? []).filter((c) => esHoy(c.fecha)).reduce((a, c) => a + c.entregado, 0) -
    (e.domicilios?.bases ?? []).filter((b) => esHoy(b.fecha)).reduce((a, b) => a + b.base, 0);

  const pendientes = e.ventas.filter((v) => v.estadoPago === 'esperando');
  return {
    pendientesConfirmar: {
      cantidad: pendientes.length,
      monto: pendientes.reduce((a, v) => a + v.total + (v.propina ?? 0) + (v.valorDomicilio ?? 0), 0),
    },
    ventasEfectivoHoy,
    abonosEfectivoHoy,
    gastosHoy,
    devolucionesHoy,
    propinasEfectivoHoy,
    domiciliosHoy,
    efectivoEsperado:
      e.baseHoy + ventasEfectivoHoy + propinasEfectivoHoy + abonosEfectivoHoy + domiciliosHoy - gastosHoy - devolucionesHoy,
  };
}
