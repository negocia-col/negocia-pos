// Se corre con: npm test
import { test, expect } from 'vitest';
import { interpretarOrden, buscarCoincidencias } from './voz-parser';
import type { Producto } from '@/features/inventario/services/products-repo';

const casos: [string, string, number, number | null][] = [
  ['vendí dos aguas', 'aguas', 2, null],
  ['Vendí dos aguas a 3.000.', 'aguas', 2, 3000],
  ['le vendí dos aguas a tres mil', 'aguas', 2, 3000],
  ['venta de 2 pilas energizer a $5.000', 'pilas energizer', 2, 5000],
  ['agua cristal 600 ml a 2000', 'agua cristal 600 ml', 1, 2000],
  ['vendí una cerveza por 4 mil 500', 'cerveza', 1, 4500],
  ['vendí media docena de huevos a 500', 'huevos', 6, 500],
  ['pilas aa 2', 'pilas aa 2', 1, null],
];

for (const [frase, consulta, cantidad, precio] of casos) {
  test(`interpretarOrden: ${frase}`, () => {
    const o = interpretarOrden(frase);
    expect([o.consulta, o.cantidad, o.precio]).toEqual([consulta, cantidad, precio]);
  });
}

test('buscarCoincidencias: "aguas" encuentra "Agua"', () => {
  const ps = [{ nombre: 'Agua' }, { nombre: 'Jabón Rey' }] as Producto[];
  expect(buscarCoincidencias('aguas', ps).map((p) => p.nombre)).toEqual(['Agua']);
});
