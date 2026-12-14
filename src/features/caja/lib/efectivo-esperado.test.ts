import { describe, it, expect } from 'vitest';
import { calcularEfectivoEsperado, type EntradaResumenCaja } from './efectivo-esperado';

const hoy = new Date(2026, 10, 13, 15, 0, 0);
const hoyTemprano = new Date(2026, 10, 13, 0, 5, 0);
const ayer = new Date(2026, 10, 12, 23, 59, 0);

function entrada(parcial: Partial<EntradaResumenCaja> = {}): EntradaResumenCaja {
  return { baseHoy: 0, ventas: [], abonos: [], gastos: [], devoluciones: [], lineas: [], hoy, ...parcial };
}

describe('calcularEfectivoEsperado', () => {
  it('sin movimientos, el esperado es la base', () => {
    expect(calcularEfectivoEsperado(entrada({ baseHoy: 50000 }))).toEqual({
      ventasEfectivoHoy: 0,
      abonosEfectivoHoy: 0,
      gastosHoy: 0,
      devolucionesHoy: 0,
      propinasEfectivoHoy: 0,
      domiciliosHoy: 0,
      efectivoEsperado: 50000,
      pendientesConfirmar: { cantidad: 0, monto: 0 },
    });
  });

  it('PRP-032: una venta esperando su pago no está en el cajón; sale como pendiente de confirmar', () => {
    const r = calcularEfectivoEsperado(entrada({
      baseHoy: 10000,
      ventas: [
        { id: 'e1', fecha: hoy, metodoPago: 'transferencia', total: 25000, propina: 2000, estadoPago: 'esperando' },
        // Esperando desde ayer: sigue pendiente (cualquier día).
        { id: 'e2', fecha: ayer, metodoPago: 'transferencia', total: 5000, estadoPago: 'esperando' },
        { id: 'c1', fecha: hoy, metodoPago: 'transferencia', total: 9000, estadoPago: 'confirmada', confirmadoPor: 'auto' },
      ],
    }));
    expect(r.efectivoEsperado).toBe(10000);
    expect(r.pendientesConfirmar).toEqual({ cantidad: 2, monto: 32000 });
  });

  it('PRP-032: "cobrar de otra forma" en efectivo entra al cajón el día que se cobró', () => {
    const r = calcularEfectivoEsperado(entrada({
      ventas: [
        { id: 'o1', fecha: ayer, metodoPago: 'efectivo', total: 7000, estadoPago: 'confirmada', confirmadoPor: 'otra_forma', confirmadoAt: hoy },
        { id: 'o2', fecha: hoyTemprano, metodoPago: 'efectivo', total: 3000, estadoPago: 'confirmada', confirmadoPor: 'otra_forma', confirmadoAt: hoy },
      ],
    }));
    expect(r.ventasEfectivoHoy).toBe(10000);
    expect(r.pendientesConfirmar.cantidad).toBe(0);
  });

  it('PRP-032: la devolución de una venta anulada (nunca cobrada) no saca plata del cajón', () => {
    const r = calcularEfectivoEsperado(entrada({
      baseHoy: 20000,
      ventas: [{ id: 'a1', fecha: hoy, metodoPago: 'efectivo', total: 4000, estadoPago: 'anulada' }],
      devoluciones: [{ saleId: 'a1', productId: 'p1', cantidad: 1, fecha: hoy }],
      lineas: [{ saleId: 'a1', productId: 'p1', precioUnit: 4000 }],
    }));
    expect(r.ventasEfectivoHoy).toBe(0);
    expect(r.devolucionesHoy).toBe(0);
    expect(r.efectivoEsperado).toBe(20000);
  });

  it('PRP-033: domicilios entran con el cuadre; la base sale el día que salió (cruza medianoche)', () => {
    const r = calcularEfectivoEsperado(
      entrada({
        baseHoy: 50000,
        // Un domicilio en efectivo liquidado hoy NO suma como venta: su plata entra con el cuadre.
        ventas: [{ id: 'd1', fecha: hoy, metodoPago: 'efectivo', total: 28000, canal: 'domicilio' }],
        domicilios: {
          // Salió ayer 11:59 p. m. con 20.000 de base y se cuadró hoy: entra todo lo entregado.
          // Salió hoy con 10.000 de base y sigue en la calle: el cajón tiene 10.000 menos.
          cuadres: [{ fecha: hoyTemprano, entregado: 20000 + 31000 }],
          bases: [{ fecha: ayer, base: 20000 }, { fecha: hoy, base: 10000 }],
        },
      })
    );
    expect(r.ventasEfectivoHoy).toBe(0);
    expect(r.domiciliosHoy).toBe(51000 - 10000);
    expect(r.efectivoEsperado).toBe(50000 + 41000);
  });

  it('día completo: efectivo + transferencia + fiado + abono + gasto + devolución de efectivo', () => {
    const r = calcularEfectivoEsperado(
      entrada({
        baseHoy: 50000,
        ventas: [
          { id: 'v1', fecha: hoy, metodoPago: 'efectivo', total: 20000 },
          { id: 'v2', fecha: hoy, metodoPago: 'transferencia', total: 30000 },
          { id: 'v3', fecha: hoy, metodoPago: 'credito', total: 15000 },
        ],
        abonos: [{ fecha: hoy, monto: 5000 }],
        gastos: [{ fecha: hoy, monto: 8000 }],
        lineas: [{ saleId: 'v1', productId: 'p1', precioUnit: 4000 }],
        devoluciones: [{ saleId: 'v1', productId: 'p1', cantidad: 2, fecha: hoy }],
      })
    );
    expect(r.ventasEfectivoHoy).toBe(20000);
    expect(r.abonosEfectivoHoy).toBe(5000);
    expect(r.gastosHoy).toBe(8000);
    expect(r.devolucionesHoy).toBe(8000);
    // 50000 + 20000 + 5000 − 8000 − 8000
    expect(r.efectivoEsperado).toBe(59000);
  });

  it('excluye movimientos de ayer', () => {
    const r = calcularEfectivoEsperado(
      entrada({
        baseHoy: 1000,
        ventas: [{ id: 'v1', fecha: ayer, metodoPago: 'efectivo', total: 99999 }],
        abonos: [{ fecha: ayer, monto: 99999 }],
        gastos: [{ fecha: ayer, monto: 99999 }],
        lineas: [{ saleId: 'v1', productId: 'p1', precioUnit: 100 }],
        devoluciones: [{ saleId: 'v1', productId: 'p1', cantidad: 1, fecha: ayer }],
      })
    );
    expect(r.efectivoEsperado).toBe(1000);
  });

  it('devolución de hoy de una venta de AYER en efectivo sí sale del cajón', () => {
    const r = calcularEfectivoEsperado(
      entrada({
        ventas: [{ id: 'v1', fecha: ayer, metodoPago: 'efectivo', total: 6000 }],
        lineas: [{ saleId: 'v1', productId: 'p1', precioUnit: 3000 }],
        devoluciones: [{ saleId: 'v1', productId: 'p1', cantidad: 1, fecha: hoy }],
      })
    );
    expect(r.ventasEfectivoHoy).toBe(0);
    expect(r.devolucionesHoy).toBe(3000);
    expect(r.efectivoEsperado).toBe(-3000);
  });

  it('devoluciones de transferencia o fiado no tocan el efectivo', () => {
    const r = calcularEfectivoEsperado(
      entrada({
        ventas: [
          { id: 'v1', fecha: hoy, metodoPago: 'transferencia', total: 5000 },
          { id: 'v2', fecha: hoy, metodoPago: 'credito', total: 5000 },
        ],
        lineas: [
          { saleId: 'v1', productId: 'p1', precioUnit: 5000 },
          { saleId: 'v2', productId: 'p1', precioUnit: 5000 },
        ],
        devoluciones: [
          { saleId: 'v1', productId: 'p1', cantidad: 1, fecha: hoy },
          { saleId: 'v2', productId: 'p1', cantidad: 1, fecha: hoy },
        ],
      })
    );
    expect(r.devolucionesHoy).toBe(0);
    expect(r.efectivoEsperado).toBe(0);
  });

  it('una devolución sin línea de venta original vale 0', () => {
    const r = calcularEfectivoEsperado(
      entrada({
        ventas: [{ id: 'v1', fecha: hoy, metodoPago: 'efectivo', total: 1000 }],
        devoluciones: [{ saleId: 'v1', productId: 'p9', cantidad: 3, fecha: hoy }],
      })
    );
    expect(r.devolucionesHoy).toBe(0);
  });

  it('BUG SOSPECHOSO (comportamiento actual): los abonos entran todos como efectivo, aunque se hayan pagado por transferencia', () => {
    // credit_payments no guarda forma de pago: cualquier abono suma al cajón.
    const r = calcularEfectivoEsperado(entrada({ abonos: [{ fecha: hoy, monto: 7000 }] }));
    expect(r.abonosEfectivoHoy).toBe(7000);
  });

  it('el esperado puede ser negativo si hay más gastos que efectivo', () => {
    const r = calcularEfectivoEsperado(entrada({ baseHoy: 1000, gastos: [{ fecha: hoy, monto: 5000 }] }));
    expect(r.efectivoEsperado).toBe(-4000);
  });
});

describe('calcularEfectivoEsperado: cargar solo lo de hoy da el MISMO resultado', () => {
  const vieja = new Date(2026, 10, 1, 10, 0, 0);
  const todo = entrada({
    baseHoy: 10000,
    ventas: [
      { id: 'hoy1', fecha: hoy, metodoPago: 'efectivo', total: 6000 },
      { id: 'contadoViejo', fecha: vieja, metodoPago: 'efectivo', total: 8000 },
      { id: 'fiadaVieja', fecha: vieja, metodoPago: 'credito', total: 9000 },
      { id: 'otraVieja', fecha: ayer, metodoPago: 'efectivo', total: 12345 },
    ],
    lineas: [
      { saleId: 'hoy1', productId: 'p1', precioUnit: 2000 },
      { saleId: 'contadoViejo', productId: 'p1', precioUnit: 4000 },
      { saleId: 'fiadaVieja', productId: 'p2', precioUnit: 3000 },
      { saleId: 'otraVieja', productId: 'p1', precioUnit: 100 },
    ],
    abonos: [
      { fecha: hoy, monto: 3000 }, // abono de hoy a una venta fiada vieja
      { fecha: vieja, monto: 5000 },
    ],
    gastos: [
      { fecha: hoy, monto: 1000 },
      { fecha: vieja, monto: 7000 },
    ],
    devoluciones: [
      { saleId: 'contadoViejo', productId: 'p1', cantidad: 1, fecha: hoy }, // de contado anterior
      { saleId: 'otraVieja', productId: 'p1', cantidad: 3, fecha: ayer },
    ],
  });

  // Lo que ahora carga resumenCajaHoy: lo de hoy + venta y líneas de las ventas devueltas hoy.
  const cargado = entrada({
    baseHoy: 10000,
    ventas: [todo.ventas[0], todo.ventas[1]],
    lineas: [todo.lineas[0], todo.lineas[1]],
    abonos: [todo.abonos[0]],
    gastos: [todo.gastos[0]],
    devoluciones: [todo.devoluciones[0]],
  });

  it('da exactamente los mismos totales', () => {
    expect(calcularEfectivoEsperado(cargado)).toEqual(calcularEfectivoEsperado(todo));
  });

  it('la venta anterior solo sirve de referencia: no suma a las ventas de hoy', () => {
    const r = calcularEfectivoEsperado(cargado);
    expect(r.ventasEfectivoHoy).toBe(6000);
    expect(r.devolucionesHoy).toBe(4000);
    // 10000 + 6000 + 3000 − 1000 − 4000
    expect(r.efectivoEsperado).toBe(14000);
  });
});

describe('PRP-030: propinas en el cajón', () => {
  it('la propina en efectivo de hoy suma al esperado en su propia línea; la de transferencia y la de ayer no', () => {
    const r = calcularEfectivoEsperado(
      entrada({
        baseHoy: 10000,
        ventas: [
          { id: 'v1', fecha: hoy, metodoPago: 'transferencia', total: 30000, propina: 3000 },
          { id: 'v2', fecha: hoy, metodoPago: 'efectivo', total: 46000, propina: 4600 },
          { id: 'v3', fecha: ayer, metodoPago: 'efectivo', total: 20000, propina: 2000 },
        ],
      })
    );
    expect(r.ventasEfectivoHoy).toBe(46000); // la venta NO incluye la propina
    expect(r.propinasEfectivoHoy).toBe(4600);
    expect(r.efectivoEsperado).toBe(10000 + 46000 + 4600);
  });
});
