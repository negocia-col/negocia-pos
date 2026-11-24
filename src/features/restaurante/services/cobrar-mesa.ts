// PRP-030 · Fase 3: cobrar la cuenta de una mesa = UNA venta normal por el
// mismo `registrarVenta` de siempre (recibo, número, formas de cobro, fiado,
// stock). La cuenta se cierra dentro de la misma transacción (ver pedidos-sql.ts).
import { eq } from 'drizzle-orm';
import { getDb } from '@/db';
import { pedidos } from '@/db/schema';
import {
  metodoLegacy,
  registrarVenta,
  type ItemCarrito,
  type VentaRegistrada,
} from '@/features/ventas/services/sales-repo';
import type { FormaDeCobro } from '@/features/negocio/services/payment-methods-repo';
import { detalleConNota, subtotalItems, validarPropina, vivos, type ItemCuenta } from '../lib/mesas';
import { cuentaDeMesa } from './pedidos-repo';

export interface CobroMesa {
  mesaId: string;
  /** El cajero que cobra (queda como vendedor de la venta). */
  vendedorId: string | null;
  forma: Pick<FormaDeCobro, 'id' | 'tipo'>;
  clienteId: string | null;
  propina: number;
  /** ¿Cobrar también lo que aún no se envió a cocina? Si no, se quita. */
  incluirBorradores: boolean;
}

/** Lo que se cobra de la cuenta: lo enviado y, si se pide, lo no enviado. */
export function itemsACobrar(items: ItemCuenta[], incluirBorradores: boolean): ItemCuenta[] {
  return items.filter((it) => it.estado === 'enviado' || (incluirBorradores && it.estado === 'borrador'));
}

/** Plato de la cuenta → línea de la venta (precio con extras; la nota va en el detalle). */
export const lineaDeVenta = (it: ItemCuenta): ItemCarrito => ({
  productId: it.productId,
  nombre: it.nombre,
  cantidad: it.cantidad,
  precioUnit: it.precioUnit,
  detalle: detalleConNota(it.detalle, it.nota),
});

/** Cobra la mesa. Si otro ya la cobró o la cuenta cambió mientras tanto, falla sin crear venta. */
export async function cobrarMesa(c: CobroMesa): Promise<VentaRegistrada> {
  const cuenta = await cuentaDeMesa(c.mesaId);
  if (!cuenta) throw new Error('Esta mesa no tiene una cuenta abierta (¿ya se cobró?).');
  const cobrables = itemsACobrar(cuenta.items, c.incluirBorradores);
  if (cobrables.length === 0) throw new Error('La cuenta no tiene platos para cobrar.');
  const subtotal = subtotalItems(cobrables);
  const esFiado = c.forma.tipo === 'fiado';
  if (esFiado && !c.clienteId) throw new Error('El fiado necesita un cliente. Elige uno o cambia la forma de cobro.');
  const propina = validarPropina(c.propina, subtotal, esFiado);
  const metodoPago = metodoLegacy(c.forma.tipo);
  try {
    return await registrarVenta({
      vendedorId: c.vendedorId,
      clienteId: c.clienteId,
      metodoPago,
      metodoPagoId: c.forma.id,
      metodoTipo: c.forma.tipo,
      esCredito: esFiado,
      items: cobrables.map(lineaDeVenta),
      mesa: {
        pedidoId: cuenta.pedidoId,
        mesaNombre: cuenta.mesaNombre,
        meseroNombre: cuenta.meseroNombre,
        propina,
        conteo: vivos(cuenta.items).length,
        subtotal,
        incluirBorradores: c.incluirBorradores,
      },
    });
  } catch (e) {
    throw await errorDeCobro(cuenta.pedidoId, e);
  }
}

/** Traduce el choque de la transacción a palabras del cajero. */
async function errorDeCobro(pedidoId: string, e: unknown): Promise<Error> {
  const [p] = await getDb().select({ estado: pedidos.estado }).from(pedidos).where(eq(pedidos.id, pedidoId));
  if (p && p.estado !== 'abierto') return new Error('Esta mesa ya fue cobrada (o liberada). No se creó otra venta.');
  if (/NOT NULL constraint failed: sales\.propina/.test(String(e))) {
    return new Error('La cuenta cambió mientras cobrabas. Revísala y cobra de nuevo.');
  }
  return e instanceof Error ? e : new Error(String(e));
}
