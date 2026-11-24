// PRP-033 · Fase 1: liquidar un domicilio = UNA venta normal por el mismo
// camino que cobrar-mesa (`registrarVenta`: recibo, número, formas de cobro,
// stock). Su pedido se cierra y el domicilio queda 'liquidado' DENTRO de la
// misma transacción (ver domicilios-sql.ts 5): liquidar dos veces no duplica.
import { eq } from 'drizzle-orm';
import { getDb } from '@/db';
import { domicilios } from '@/db/schema';
import { metodoLegacy, registrarVenta, type VentaRegistrada } from '@/features/ventas/services/sales-repo';
import type { FormaDeCobro } from '@/features/negocio/services/payment-methods-repo';
import { lineaDeVenta } from '@/features/restaurante/services/cobrar-mesa';
import { obtenerDomicilio } from './domicilios-repo';

export interface LiquidarDomicilio {
  domicilioId: string;
  /** El cajero que liquida (queda como vendedor de la venta). */
  vendedorId: string | null;
  /** La forma de cobro concreta (qué Nequi, qué cuenta). Debe ser del tipo del domicilio. */
  forma: Pick<FormaDeCobro, 'id' | 'tipo'>;
}

/**
 * Convierte el domicilio que volvió en venta. Una transferencia sin pago del
 * confirmador detrás queda "sin confirmar" (sale en rojo en el cuadre).
 */
export async function liquidarDomicilio(l: LiquidarDomicilio): Promise<VentaRegistrada> {
  const d = await obtenerDomicilio(l.domicilioId);
  if (!d) throw new Error('Ese domicilio no existe.');
  if (d.estado === 'liquidado') throw new Error('Este domicilio ya se liquidó. No se creó otra venta.');
  if (d.estado !== 'en_calle' && d.estado !== 'entregado') {
    throw new Error('Solo se liquida un domicilio que salió y se entregó.');
  }
  if (l.forma.tipo !== d.formaPago) {
    throw new Error(`Este domicilio se cobra por ${d.formaPago}: escoge una forma de cobro de ese tipo.`);
  }
  try {
    return await registrarVenta({
      vendedorId: l.vendedorId,
      clienteId: d.clienteId,
      metodoPago: metodoLegacy(l.forma.tipo),
      metodoPagoId: l.forma.id,
      metodoTipo: l.forma.tipo,
      items: d.items.map(lineaDeVenta),
      mesa: {
        pedidoId: d.pedidoId, mesaNombre: 'Domicilio', meseroNombre: null, propina: 0,
        conteo: d.items.length, subtotal: d.subtotal, incluirBorradores: false,
      },
      domicilio: {
        domicilioId: d.id, domiciliarioNombre: d.domiciliarioNombre, valorDomicilio: d.valorDomicilio,
        valorDomicilioDe: d.valorDomicilioDe, metodoPagoId: l.forma.id,
      },
    });
  } catch (e) {
    throw await errorDeLiquidar(d.id, e);
  }
}

/** Traduce el choque de la transacción a palabras del cajero. */
async function errorDeLiquidar(id: string, e: unknown): Promise<Error> {
  const [f] = await getDb().select({ estado: domicilios.estado }).from(domicilios).where(eq(domicilios.id, id));
  if (f?.estado === 'liquidado') return new Error('Este domicilio ya se liquidó. No se creó otra venta.');
  if (/NOT NULL constraint failed: sales\.(propina|valor_domicilio)/.test(String(e))) {
    return new Error('El domicilio cambió mientras lo liquidabas. Revísalo y liquida de nuevo.');
  }
  return e instanceof Error ? e : new Error(String(e));
}
