import { esHoy as esDeHoy } from '@/shared/lib/fechas';

export interface VentaCaja {
  id: string;
  fecha: Date;
  metodoPago: string;
  total: number;
  /** PRP-030: propina voluntaria (fuera de total). Opcional: 0 si no viene. */
  propina?: number;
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
  efectivoEsperado: number;
}

/**
 * Cuánto efectivo debería haber en el cajón:
 * base + ventas en efectivo + propinas en efectivo + abonos − gastos − devoluciones de ventas en efectivo.
 * Transferencias y fiado nuevo no tocan el cajón. Las devoluciones valen el precio
 * de la línea original × cantidad.
 */
export function calcularEfectivoEsperado(e: EntradaResumenCaja): TotalesCaja {
  const esHoy = (f: Date) => esDeHoy(f, e.hoy);

  const enEfectivoHoy = e.ventas.filter((v) => v.metodoPago === 'efectivo' && esHoy(v.fecha));
  const ventasEfectivoHoy = enEfectivoHoy.reduce((a, v) => a + v.total, 0);
  // PRP-030: la propina entra al cajón pero va en su propia línea (no es venta).
  const propinasEfectivoHoy = enEfectivoHoy.reduce((a, v) => a + (v.propina ?? 0), 0);
  // Los abonos de fiado se reciben en el mostrador (efectivo): suman al cajón.
  const abonosEfectivoHoy = e.abonos.filter((p) => esHoy(p.fecha)).reduce((a, p) => a + p.monto, 0);
  const gastosHoy = e.gastos.filter((g) => esHoy(g.fecha)).reduce((a, g) => a + g.monto, 0);

  // Devoluciones de ventas en EFECTIVO: esa plata sale del cajón. Las de fiado
  // bajan el saldo del crédito y las de transferencia no tocan el efectivo.
  const metodoPorVenta = new Map(e.ventas.map((v) => [v.id, v.metodoPago]));
  const precioVenta = new Map(e.lineas.map((it) => [`${it.saleId}|${it.productId}`, it.precioUnit]));
  const devolucionesHoy = e.devoluciones
    .filter((d) => esHoy(d.fecha) && metodoPorVenta.get(d.saleId) === 'efectivo')
    .reduce((a, d) => a + (precioVenta.get(`${d.saleId}|${d.productId}`) ?? 0) * d.cantidad, 0);

  return {
    ventasEfectivoHoy,
    abonosEfectivoHoy,
    gastosHoy,
    devolucionesHoy,
    propinasEfectivoHoy,
    efectivoEsperado:
      e.baseHoy + ventasEfectivoHoy + propinasEfectivoHoy + abonosEfectivoHoy - gastosHoy - devolucionesHoy,
  };
}
