import { describe, it, expect } from 'vitest';
import { armarTandas, partir, ORDEN_TABLAS, type EntradaLote } from './tandas';

function vacio(): EntradaLote {
  return {
    paymentMethods: [],
    categories: [],
    suppliers: [],
    customers: [],
    products: [],
    sales: [],
    saleItems: [],
    credits: [],
    creditPayments: [],
    expenses: [],
    returns: [],
    wastage: [],
    quotes: [],
    deletions: [],
  };
}
const filas = (n: number, p: string) => Array.from({ length: n }, (_, i) => ({ id: `${p}${i}` }));

describe('armarTandas', () => {
  it('lote vacío no genera tandas', () => {
    expect(armarTandas(vacio())).toEqual([]);
  });

  it('un lote chico va en una sola tanda con solo las claves con filas', () => {
    const l = vacio();
    l.products = filas(2, 'p');
    l.expenses = filas(1, 'e');
    const t = armarTandas(l);
    expect(t).toHaveLength(1);
    expect(Object.keys(t[0].lote)).toEqual(['products', 'expenses']);
    expect(t[0].filas).toBe(3);
  });

  it('respeta el tope de filas', () => {
    const l = vacio();
    l.products = filas(650, 'p');
    const t = armarTandas(l, 300);
    expect(t.map((x) => x.filas)).toEqual([300, 300, 50]);
  });

  it('respeta el orden de dependencias entre tandas', () => {
    const l = vacio();
    // Se llenan en desorden a propósito.
    l.deletions = filas(200, 'd');
    l.quotes = filas(200, 'q');
    l.wastage = filas(200, 'w');
    l.returns = filas(200, 'r');
    l.expenses = filas(200, 'e');
    l.creditPayments = filas(200, 'a');
    l.credits = filas(200, 'c');
    l.sales = filas(200, 's');
    l.products = filas(200, 'p');
    l.customers = filas(200, 'cl');
    l.suppliers = filas(200, 'su');
    l.categories = filas(200, 'ca');
    l.paymentMethods = filas(200, 'pm');
    const secuencia = armarTandas(l, 300).flatMap((t) => Object.keys(t.lote));
    const unicas = secuencia.filter((c, i) => secuencia.indexOf(c) === i);
    expect(unicas).toEqual([...ORDEN_TABLAS]);
    // Y cada clave aparece sin volver atrás (orden no decreciente).
    const idx = secuencia.map((c) => (ORDEN_TABLAS as readonly string[]).indexOf(c));
    expect(idx).toEqual([...idx].sort((a, b) => a - b));
  });

  it('la venta viaja junto a sus líneas y nunca se parte', () => {
    const l = vacio();
    l.sales = filas(10, 's');
    // 10 líneas por venta → cada venta pesa 11; con tope 25 caben 2 por tanda.
    l.saleItems = l.sales.flatMap((v) =>
      Array.from({ length: 10 }, (_, i) => ({ id: `${v.id}-l${i}`, saleId: v.id }))
    );
    const t = armarTandas(l, 25);
    for (const tanda of t) {
      const ventas = (tanda.lote.sales ?? []).map((v) => v.id);
      const lineas = tanda.lote.saleItems ?? [];
      expect(tanda.filas).toBeLessThanOrEqual(25);
      expect(lineas.every((x) => ventas.includes(x.saleId))).toBe(true);
      expect(lineas).toHaveLength(ventas.length * 10);
    }
    expect(t.flatMap((x) => x.lote.sales ?? [])).toHaveLength(10);
    expect(t.flatMap((x) => x.lote.saleItems ?? [])).toHaveLength(100);
  });

  it('una venta más grande que el tope va sola, completa', () => {
    const l = vacio();
    l.products = filas(5, 'p');
    l.sales = filas(2, 's');
    l.saleItems = Array.from({ length: 40 }, (_, i) => ({ id: `l${i}`, saleId: 's0' }));
    const t = armarTandas(l, 20);
    const grande = t.find((x) => (x.lote.saleItems ?? []).length === 40);
    expect(grande).toBeDefined();
    expect(grande!.lote.sales).toHaveLength(1);
    expect(grande!.filas).toBe(41);
  });

  it('las líneas sin su venta en el lote no se envían', () => {
    const l = vacio();
    l.saleItems = [{ id: 'x', saleId: 'no-esta' }];
    expect(armarTandas(l)).toEqual([]);
  });
});

describe('partir', () => {
  it('parte en bloques', () => {
    expect(partir([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(partir([], 2)).toEqual([]);
  });
});
