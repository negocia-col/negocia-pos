import { describe, it, expect } from 'vitest';
import { inicioDePeriodo as rangoDesde } from '@/shared/lib/fechas';
import { calcularReporte, agregarGastos, type FilasReporte } from './calculo-reporte';

const ahora = new Date(2026, 10, 13, 15, 0, 0); // viernes 13 nov 2026
const hoy = new Date(2026, 10, 13, 10, 0, 0);
const ayer = new Date(2026, 10, 12, 10, 0, 0);
const desdeHoy = rangoDesde('hoy', ahora);

const productos = [
  { id: 'p1', costo: 600, precio: 1000, stock: 10, stockMin: 5, activo: true },
  { id: 'p2', costo: 1000, precio: 2000, stock: 2, stockMin: 3, activo: true },
  { id: 'viejo', costo: 100, precio: 200, stock: 50, stockMin: 1, activo: false },
];

function filas(p: Partial<FilasReporte> = {}): FilasReporte {
  return {
    ventas: [], items: [], gastos: [], productos, creditos: [], abonos: [], devoluciones: [],
    formasPago: [], ...p,
  };
}

describe('rangoDesde', () => {
  it("'todo' no tiene inicio", () => {
    expect(rangoDesde('todo', ahora)).toBeNull();
  });
  it("'hoy' arranca a medianoche de hoy", () => {
    expect(rangoDesde('hoy', ahora)).toEqual(new Date(2026, 10, 13, 0, 0, 0, 0));
  });
  it("'semana' son 7 días contando hoy", () => {
    expect(rangoDesde('semana', ahora)).toEqual(new Date(2026, 10, 7, 0, 0, 0, 0));
  });
  it("'mes' arranca el día 1", () => {
    expect(rangoDesde('mes', ahora)).toEqual(new Date(2026, 10, 1));
  });
});

describe('agregarGastos', () => {
  it('agrupa por categoría, mayor primero', () => {
    const r = agregarGastos([
      { categoria: 'Arriendo', monto: 100 },
      { categoria: 'Servicios', monto: 300 },
      { categoria: 'Arriendo', monto: 50 },
    ]);
    expect(r).toEqual({
      total: 450,
      porCategoria: [
        { categoria: 'Servicios', monto: 300 },
        { categoria: 'Arriendo', monto: 150 },
      ],
    });
  });
});

describe('calcularReporte', () => {
  it('sin datos, todo en cero excepto la foto de inventario', () => {
    const r = calcularReporte(filas(), null);
    expect(r.ventas.total).toBe(0);
    expect(r.ingresos).toEqual({ contado: 0, abonos: 0, total: 0, porConfirmar: { monto: 0, cantidad: 0 } });
    expect(r.gananciaBruta).toBe(0);
    expect(r.utilidadNeta).toBe(0);
    // Solo activos: p1 10×600 + p2 2×1000; el inactivo no cuenta.
    expect(r.inventario).toEqual({ valorCosto: 8000, valorVenta: 14000, numProductos: 2, bajoStock: 1 });
  });

  it('venta de contado: ingreso y ganancia completos', () => {
    const r = calcularReporte(
      filas({
        ventas: [{ id: 'v1', fecha: hoy, total: 3000, metodoPago: 'efectivo' }],
        items: [{ saleId: 'v1', productId: 'p1', cantidad: 3, precioUnit: 1000 }],
      }),
      desdeHoy
    );
    expect(r.ventas).toMatchObject({ total: 3000, numVentas: 1, efectivo: 3000 });
    expect(r.ingresos).toEqual({ contado: 3000, abonos: 0, total: 3000, porConfirmar: { monto: 0, cantidad: 0 } });
    expect(r.gananciaBruta).toBe(1200); // (1000 − 600) × 3
    expect(r.utilidadNeta).toBe(1200);
  });

  it('PRP-032: venta esperando su transferencia: despachada, NO cobrada; confirmada sí cuenta', () => {
    const base = {
      items: [{ saleId: 'v1', productId: 'p1', cantidad: 3, precioUnit: 1000 }],
      devoluciones: [],
    };
    const esperando = calcularReporte(filas({
      ...base, ventas: [{ id: 'v1', fecha: hoy, total: 3000, metodoPago: 'transferencia', estadoPago: 'esperando' }],
    }), desdeHoy);
    expect(esperando.ventas).toMatchObject({ total: 3000, transferencia: 3000 });
    expect(esperando.ingresos).toEqual({ contado: 0, abonos: 0, total: 0, porConfirmar: { monto: 3000, cantidad: 1 } });
    expect(esperando.gananciaBruta).toBe(0);
    const confirmada = calcularReporte(filas({
      ...base, ventas: [{ id: 'v1', fecha: hoy, total: 3000, metodoPago: 'transferencia', estadoPago: 'confirmada' }],
    }), desdeHoy);
    expect(confirmada.ingresos).toEqual({ contado: 3000, abonos: 0, total: 3000, porConfirmar: { monto: 0, cantidad: 0 } });
    expect(confirmada.gananciaBruta).toBe(1200);
  });

  it('PRP-032: venta anulada (devolución completa) no suma ni resta plata', () => {
    const r = calcularReporte(filas({
      ventas: [{ id: 'v1', fecha: hoy, total: 3000, metodoPago: 'transferencia', estadoPago: 'anulada' }],
      items: [{ saleId: 'v1', productId: 'p1', cantidad: 3, precioUnit: 1000 }],
      devoluciones: [{ saleId: 'v1', productId: 'p1', cantidad: 3, fecha: hoy }],
    }), desdeHoy);
    expect(r.ingresos.total).toBe(0);
    expect(r.devoluciones.monto).toBe(0);
    expect(r.gananciaBruta).toBe(0);
  });

  it('venta fiada con abono parcial: la ganancia se prorratea por lo abonado', () => {
    const r = calcularReporte(
      filas({
        ventas: [{ id: 'v1', fecha: hoy, total: 10000, metodoPago: 'credito' }],
        // 10 × 1000 = 10000 de venta, ganancia 4000 → margen 40%.
        items: [{ saleId: 'v1', productId: 'p1', cantidad: 10, precioUnit: 1000 }],
        creditos: [{ id: 'c1', clienteId: 'cli', saleId: 'v1', saldo: 7500, estado: 'activo' }],
        abonos: [{ creditId: 'c1', fecha: hoy, monto: 2500 }],
      }),
      desdeHoy
    );
    expect(r.ventas).toMatchObject({ total: 10000, credito: 10000 });
    // El fiado nuevo no es ingreso: solo entra el abono.
    expect(r.ingresos).toEqual({ contado: 0, abonos: 2500, total: 2500, porConfirmar: { monto: 0, cantidad: 0 } });
    expect(r.gananciaBruta).toBeCloseTo(1000); // 2500 × 40%
    expect(r.creditos).toEqual({ porCobrar: 7500, numDeudores: 1 });
  });

  it('devolución de contado resta plata y ganancia', () => {
    const r = calcularReporte(
      filas({
        ventas: [{ id: 'v1', fecha: hoy, total: 4000, metodoPago: 'transferencia' }],
        items: [{ saleId: 'v1', productId: 'p1', cantidad: 4, precioUnit: 1000 }],
        devoluciones: [{ saleId: 'v1', productId: 'p1', cantidad: 1, fecha: hoy }],
      }),
      desdeHoy
    );
    expect(r.devoluciones).toEqual({ monto: 1000, ganancia: 400, numDevoluciones: 1 });
    expect(r.ingresos).toEqual({ contado: 4000, abonos: 0, total: 3000, porConfirmar: { monto: 0, cantidad: 0 } });
    expect(r.gananciaBruta).toBe(1200); // 1600 − 400
  });

  it('devolución de venta fiada no cuenta en el reporte', () => {
    const r = calcularReporte(
      filas({
        ventas: [{ id: 'v1', fecha: hoy, total: 1000, metodoPago: 'credito' }],
        items: [{ saleId: 'v1', productId: 'p1', cantidad: 1, precioUnit: 1000 }],
        devoluciones: [{ saleId: 'v1', productId: 'p1', cantidad: 1, fecha: hoy }],
      }),
      desdeHoy
    );
    expect(r.devoluciones.numDevoluciones).toBe(0);
    expect(r.ingresos.total).toBe(0);
  });

  it("periodo 'hoy' excluye ventas, gastos, abonos y devoluciones de ayer", () => {
    const base = filas({
      ventas: [
        { id: 'vh', fecha: hoy, total: 1000, metodoPago: 'efectivo' },
        { id: 'va', fecha: ayer, total: 9000, metodoPago: 'efectivo' },
      ],
      items: [
        { saleId: 'vh', productId: 'p1', cantidad: 1, precioUnit: 1000 },
        { saleId: 'va', productId: 'p1', cantidad: 9, precioUnit: 1000 },
      ],
      gastos: [
        { fecha: hoy, categoria: 'Otros', monto: 100 },
        { fecha: ayer, categoria: 'Otros', monto: 5000 },
      ],
      creditos: [{ id: 'c1', clienteId: 'cli', saleId: 'va', saldo: 0, estado: 'pagado' }],
      abonos: [{ creditId: 'c1', fecha: ayer, monto: 777 }],
      devoluciones: [{ saleId: 'va', productId: 'p1', cantidad: 1, fecha: ayer }],
    });
    const r = calcularReporte(base, desdeHoy);
    expect(r.ventas.numVentas).toBe(1);
    expect(r.ingresos).toEqual({ contado: 1000, abonos: 0, total: 1000, porConfirmar: { monto: 0, cantidad: 0 } });
    expect(r.gastos.total).toBe(100);
    expect(r.devoluciones.numDevoluciones).toBe(0);
    expect(r.gananciaBruta).toBe(400);
    expect(r.utilidadNeta).toBe(300);

    // Con 'todo' sí entra lo de ayer.
    const todo = calcularReporte(base, null);
    expect(todo.ventas.numVentas).toBe(2);
    expect(todo.gastos.total).toBe(5100);
  });

  it('desglosa por forma de cobro con su nombre, y usa etiquetas viejas si no hay forma', () => {
    const r = calcularReporte(
      filas({
        formasPago: [{ id: 'f1', nombre: 'Nequi Yojhan' }],
        ventas: [
          { id: 'v1', fecha: hoy, total: 5000, metodoPago: 'transferencia', metodoPagoId: 'f1' },
          { id: 'v2', fecha: hoy, total: 2000, metodoPago: 'efectivo' },
          { id: 'v3', fecha: hoy, total: 1000, metodoPago: 'credito' },
        ],
      }),
      null
    );
    expect(r.ventas.porMetodo).toEqual([
      { nombre: 'Nequi Yojhan', tipo: 'transferencia', total: 5000, numVentas: 1 },
      { nombre: 'Efectivo', tipo: 'efectivo', total: 2000, numVentas: 1 },
      { nombre: 'Fiado', tipo: 'fiado', total: 1000, numVentas: 1 },
    ]);
    expect(r.ventas).toMatchObject({ total: 8000, efectivo: 2000, transferencia: 5000, credito: 1000 });
  });

  it('ganancia histórica: cambiar el costo actual del producto no cambia una venta con costoUnit', () => {
    const venta = {
      ventas: [{ id: 'v1', fecha: hoy, total: 3000, metodoPago: 'efectivo' }],
      items: [{ saleId: 'v1', productId: 'p1', cantidad: 3, precioUnit: 1000, costoUnit: 600 }],
      devoluciones: [{ saleId: 'v1', productId: 'p1', cantidad: 1, fecha: hoy }],
    };
    const base = calcularReporte(filas(venta), desdeHoy);
    // El costo actual sube de 600 a 900: la venta ya hecha conserva su ganancia.
    const subio = productos.map((p) => (p.id === 'p1' ? { ...p, costo: 900 } : p));
    const despues = calcularReporte(filas({ ...venta, productos: subio }), desdeHoy);
    expect(base.gananciaBruta).toBe(800); // (400 × 3) − 400 de la devolución
    expect(despues.gananciaBruta).toBe(base.gananciaBruta);
    expect(despues.devoluciones.ganancia).toBe(400); // usa el costo de la línea vendida
  });

  it('sin costoUnit (dato viejo) cae al costo actual del producto', () => {
    const r = calcularReporte(
      filas({
        ventas: [{ id: 'v1', fecha: hoy, total: 1000, metodoPago: 'efectivo' }],
        items: [{ saleId: 'v1', productId: 'p1', cantidad: 1, precioUnit: 1000, costoUnit: null }],
      }),
      desdeHoy
    );
    expect(r.gananciaBruta).toBe(400);
  });

  it('el margen de un fiado prorrateado usa el costo de la línea', () => {
    const r = calcularReporte(
      filas({
        ventas: [{ id: 'v1', fecha: hoy, total: 1000, metodoPago: 'credito' }],
        items: [{ saleId: 'v1', productId: 'p1', cantidad: 1, precioUnit: 1000, costoUnit: 500 }],
        creditos: [{ id: 'c1', clienteId: 'a', saleId: 'v1', saldo: 500, estado: 'activo' }],
        abonos: [{ creditId: 'c1', fecha: hoy, monto: 500 }],
      }),
      desdeHoy
    );
    expect(r.gananciaBruta).toBeCloseTo(250); // margen 50% (no 40% del costo actual)
  });

  it('tarjeta (guardada como transferencia en el método viejo) se separa y cuenta como contado', () => {
    const r = calcularReporte(
      filas({
        ventas: [
          { id: 'v1', fecha: hoy, total: 4000, metodoPago: 'transferencia', metodoTipo: 'tarjeta' },
          { id: 'v2', fecha: hoy, total: 2000, metodoPago: 'transferencia', metodoTipo: 'transferencia' },
          { id: 'v3', fecha: hoy, total: 1000, metodoPago: 'transferencia' }, // muy vieja: sin tipo
          { id: 'v4', fecha: hoy, total: 500, metodoPago: 'credito', metodoTipo: 'fiado' },
        ],
        items: [{ saleId: 'v1', productId: 'p1', cantidad: 4, precioUnit: 1000 }],
        devoluciones: [{ saleId: 'v1', productId: 'p1', cantidad: 1, fecha: hoy }],
      }),
      desdeHoy
    );
    expect(r.ventas).toMatchObject({ total: 7500, transferencia: 3000, tarjeta: 4000, efectivo: 0, credito: 500 });
    expect(r.ingresos.contado).toBe(7000); // todo menos fiado
    expect(r.devoluciones.numDevoluciones).toBe(1); // la de tarjeta es de contado
  });

  it('créditos: cuenta deudores únicos y salta los saldados', () => {
    const r = calcularReporte(
      filas({
        creditos: [
          { id: 'c1', clienteId: 'a', saleId: null, saldo: 100, estado: 'activo' },
          { id: 'c2', clienteId: 'a', saleId: null, saldo: 200, estado: 'activo' },
          { id: 'c3', clienteId: 'b', saleId: null, saldo: 0, estado: 'pagado' },
        ],
      }),
      null
    );
    expect(r.creditos).toEqual({ porCobrar: 300, numDeudores: 1 });
  });

  it('BUG SOSPECHOSO (comportamiento actual): un producto sin costo registrado (borrado) cuenta todo su precio como ganancia', () => {
    const r = calcularReporte(
      filas({
        ventas: [{ id: 'v1', fecha: ayer, total: 1000, metodoPago: 'efectivo' }],
        items: [{ saleId: 'v1', productId: 'sin-producto', cantidad: 1, precioUnit: 1000 }],
      }),
      null
    );
    // costo desconocido = 0 → ganancia = 1000 (100% de margen).
    expect(r.gananciaBruta).toBe(1000);
  });
});

describe('calcularReporte: cargar solo lo necesario da el MISMO resultado', () => {
  const viejaFiada = new Date(2026, 9, 20, 10, 0, 0);
  const viejaContado = new Date(2026, 10, 5, 10, 0, 0);
  const otraVieja = new Date(2026, 8, 1, 10, 0, 0);

  const todas: FilasReporte = filas({
    ventas: [
      { id: 'hoy1', fecha: hoy, total: 3000, metodoPago: 'efectivo' },
      { id: 'fiadaVieja', fecha: viejaFiada, total: 10000, metodoPago: 'credito' },
      { id: 'contadoViejo', fecha: viejaContado, total: 4000, metodoPago: 'efectivo' },
      { id: 'otra', fecha: otraVieja, total: 99999, metodoPago: 'efectivo' },
    ],
    items: [
      { saleId: 'hoy1', productId: 'p1', cantidad: 3, precioUnit: 1000 },
      { saleId: 'fiadaVieja', productId: 'p2', cantidad: 5, precioUnit: 2000, costoUnit: 1000 },
      { saleId: 'contadoViejo', productId: 'p1', cantidad: 4, precioUnit: 1000, costoUnit: 500 },
      { saleId: 'otra', productId: 'p1', cantidad: 9, precioUnit: 1000 },
    ],
    gastos: [
      { fecha: hoy, categoria: 'Servicios', monto: 700 },
      { fecha: otraVieja, categoria: 'Arriendo', monto: 50000 },
    ],
    creditos: [
      { id: 'c1', clienteId: 'cli1', saleId: 'fiadaVieja', saldo: 6000, estado: 'activo' },
      { id: 'c2', clienteId: 'cli2', saleId: 'otra', saldo: 0, estado: 'pagado' },
    ],
    abonos: [
      { creditId: 'c1', fecha: hoy, monto: 4000 },
      { creditId: 'c2', fecha: otraVieja, monto: 777 },
    ],
    devoluciones: [
      { saleId: 'contadoViejo', productId: 'p1', cantidad: 2, fecha: hoy },
      { saleId: 'otra', productId: 'p1', cantidad: 1, fecha: otraVieja },
    ],
  });

  // Lo que ahora carga generarReporte('hoy'): rango + filas de referencia.
  const cargadas: FilasReporte = filas({
    ventas: [todas.ventas[0], todas.ventas[2]], // hoy + la vieja que cita la devolución
    items: todas.items.slice(0, 3), // sin las líneas de 'otra'
    gastos: [todas.gastos[0]],
    creditos: [todas.creditos[0]], // el activo (cita el abono de hoy); c2 no se carga
    abonos: [todas.abonos[0]],
    devoluciones: [todas.devoluciones[0]],
  });

  it('da exactamente el mismo reporte', () => {
    expect(calcularReporte(cargadas, desdeHoy)).toEqual(calcularReporte(todas, desdeHoy));
  });

  it('las ventas extra de referencia NO entran a los totales del periodo', () => {
    const r = calcularReporte(cargadas, desdeHoy);
    expect(r.ventas.numVentas).toBe(1);
    expect(r.ventas.total).toBe(3000);
    expect(r.ingresos.contado).toBe(3000);
    // contado 3000 + abono 4000 − devuelto 2×1000
    expect(r.ingresos.abonos).toBe(4000);
    expect(r.ingresos.total).toBe(5000);
    expect(r.devoluciones.monto).toBe(2000);
    // ganancia: contado 3×400 + abono 4000×(5000/10000) − devuelto 2×(1000−500)
    expect(r.gananciaBruta).toBe(1200 + 2000 - 1000);
  });
});
