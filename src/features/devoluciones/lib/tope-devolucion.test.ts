import { describe, it, expect } from 'vitest';
import { calcularTopes, validarDevolucion } from './tope-devolucion';

const lineas = [
  { productId: 'agua', cantidad: 3, precioUnit: 2000 },
  { productId: 'pan', cantidad: 2, precioUnit: 500 },
];

describe('calcularTopes', () => {
  it('sin devoluciones previas, todo lo vendido es devolvible', () => {
    expect(calcularTopes(lineas, [])).toEqual([
      { productId: 'agua', vendidas: 3, devueltas: 0, devolvible: 3, precioUnit: 2000 },
      { productId: 'pan', vendidas: 2, devueltas: 0, devolvible: 2, precioUnit: 500 },
    ]);
  });

  it('descuenta una devolución parcial previa', () => {
    const r = calcularTopes(lineas, [{ productId: 'agua', cantidad: 1 }]);
    expect(r[0]).toMatchObject({ devueltas: 1, devolvible: 2 });
    expect(r[1]).toMatchObject({ devueltas: 0, devolvible: 2 });
  });

  it('suma varias devoluciones previas del mismo producto', () => {
    const r = calcularTopes(lineas, [
      { productId: 'agua', cantidad: 1 },
      { productId: 'agua', cantidad: 2 },
    ]);
    expect(r[0]).toMatchObject({ devueltas: 3, devolvible: 0 });
  });

  it('ignora devoluciones de productos que no están en la venta', () => {
    const r = calcularTopes(lineas, [{ productId: 'otro', cantidad: 5 }]);
    expect(r.map((l) => l.devolvible)).toEqual([3, 2]);
  });

  it('venta sin líneas da lista vacía', () => {
    expect(calcularTopes([], [])).toEqual([]);
  });
});

describe('validarDevolucion', () => {
  const topes = calcularTopes(lineas, [{ productId: 'agua', cantidad: 1 }]);

  it('acepta devolver hasta el tope exacto', () => {
    expect(validarDevolucion(topes, [{ productId: 'agua', cantidad: 2 }])).toEqual([
      { productId: 'agua', cantidad: 2 },
    ]);
  });

  it('rechaza devolver más de lo vendido', () => {
    expect(() => validarDevolucion(topes, [{ productId: 'pan', cantidad: 3 }])).toThrow(
      'No puedes devolver más de lo vendido'
    );
  });

  it('rechaza devolver más de lo que queda tras una devolución parcial previa', () => {
    // Se vendieron 3 aguas y ya se devolvió 1: quedan 2, pedir 3 falla.
    expect(() => validarDevolucion(topes, [{ productId: 'agua', cantidad: 3 }])).toThrow(
      'No puedes devolver más de lo vendido'
    );
  });

  it('rechaza un producto que no está en la venta', () => {
    expect(() => validarDevolucion(topes, [{ productId: 'otro', cantidad: 1 }])).toThrow(
      'No puedes devolver más de lo vendido'
    );
  });

  it('rechaza si no hay nada que devolver (vacío o cantidades <= 0)', () => {
    expect(() => validarDevolucion(topes, [])).toThrow('Elige al menos un producto a devolver');
    expect(() =>
      validarDevolucion(topes, [
        { productId: 'agua', cantidad: 0 },
        { productId: 'pan', cantidad: -1 },
      ])
    ).toThrow('Elige al menos un producto a devolver');
  });

  it('descarta las líneas con cantidad 0 y devuelve el resto', () => {
    expect(
      validarDevolucion(topes, [
        { productId: 'agua', cantidad: 0 },
        { productId: 'pan', cantidad: 1 },
      ])
    ).toEqual([{ productId: 'pan', cantidad: 1 }]);
  });

  it('tolera 0.001 de ruido de floats sobre el tope', () => {
    expect(() => validarDevolucion(topes, [{ productId: 'pan', cantidad: 2.0005 }])).not.toThrow();
    expect(() => validarDevolucion(topes, [{ productId: 'pan', cantidad: 2.01 }])).toThrow();
  });

  it('suma las cantidades cuando el mismo producto viene repetido en el pedido', () => {
    // 2 + 2 contra un tope de 2 supera el tope.
    expect(() =>
      validarDevolucion(topes, [
        { productId: 'pan', cantidad: 2 },
        { productId: 'pan', cantidad: 2 },
      ])
    ).toThrow('No puedes devolver más de lo vendido');
  });

  it('repetido dentro del tope: junta las líneas en una sola', () => {
    expect(
      validarDevolucion(topes, [
        { productId: 'pan', cantidad: 1 },
        { productId: 'pan', cantidad: 1 },
      ])
    ).toEqual([{ productId: 'pan', cantidad: 2 }]);
  });
});

describe('PRP-030: el mismo producto en dos líneas', () => {
  const dos = [
    { id: 'l1', productId: 'almuerzo', cantidad: 1, precioUnit: 14000 },
    { id: 'l2', productId: 'almuerzo', cantidad: 2, precioUnit: 16000 },
  ];

  it('una devolución con línea cuenta solo en su línea', () => {
    const r = calcularTopes(dos, [{ saleItemId: 'l2', productId: 'almuerzo', cantidad: 1 }]);
    expect(r.map((l) => l.devolvible)).toEqual([1, 1]);
  });

  it('una devolución vieja (sin línea) se reparte en orden', () => {
    const r = calcularTopes(dos, [{ productId: 'almuerzo', cantidad: 2 }]);
    expect(r.map((l) => l.devolvible)).toEqual([0, 1]);
  });

  it('pedir por línea respeta el tope de esa línea, aunque la otra tenga cupo', () => {
    const topes = calcularTopes(dos, []);
    expect(() => validarDevolucion(topes, [{ saleItemId: 'l1', productId: 'almuerzo', cantidad: 2 }])).toThrow(
      'No puedes devolver más de lo vendido'
    );
    expect(validarDevolucion(topes, [{ saleItemId: 'l2', productId: 'almuerzo', cantidad: 2 }])).toEqual([
      { saleItemId: 'l2', productId: 'almuerzo', cantidad: 2 },
    ]);
  });

  it('pedir solo por producto se reparte entre sus líneas', () => {
    expect(validarDevolucion(calcularTopes(dos, []), [{ productId: 'almuerzo', cantidad: 3 }])).toEqual([
      { saleItemId: 'l1', productId: 'almuerzo', cantidad: 1 },
      { saleItemId: 'l2', productId: 'almuerzo', cantidad: 2 },
    ]);
  });
});
