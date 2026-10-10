// Se corre con: npx tsx --test src/features/voz/voz-parser.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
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
    assert.deepEqual([o.consulta, o.cantidad, o.precio], [consulta, cantidad, precio]);
  });
}

test('buscarCoincidencias: "aguas" encuentra "Agua"', () => {
  const ps = [{ nombre: 'Agua' }, { nombre: 'Jabón Rey' }] as Producto[];
  assert.deepEqual(buscarCoincidencias('aguas', ps).map((p) => p.nombre), ['Agua']);
});
