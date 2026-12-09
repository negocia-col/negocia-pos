// PRP-034: controles en la caja, contra SQLite REAL en memoria con las migraciones de verdad.
import { beforeAll, describe, expect, test, vi } from 'vitest';
import { eq } from 'drizzle-orm';

vi.mock('@/db', async () => {
  const { drizzle } = await import('drizzle-orm/sqlite-proxy');
  const schema = await import('@/db/schema');
  const fs = await import('node:fs');
  const path = await import('node:path');
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { DatabaseSync } = (process as any).getBuiltinModule('node:sqlite');
  const raw = new DatabaseSync(':memory:');
  const dir = path.resolve(process.cwd(), 'src-tauri/migrations');
  for (const f of fs.readdirSync(dir).filter((n: string) => n.endsWith('.sql')).sort()) {
    raw.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
  }
  const norm = (p: unknown[]) => p.map((v) => (typeof v === 'boolean' ? (v ? 1 : 0) : v));
  const db = drizzle(
    async (sql: string, params: unknown[], method: string) => {
      const st = raw.prepare(sql);
      if (method === 'run') { st.run(...norm(params)); return { rows: [] }; }
      const rows = (st.all(...norm(params)) as Record<string, unknown>[]).map((r) => Object.values(r));
      return { rows: method === 'get' ? (rows[0] ?? []) : rows };
    },
    { schema }
  );
  return {
    getDb: () => db,
    ejecutarTransaccion: async (qs: { toSQL(): { sql: string; params: unknown[] } }[]) => {
      raw.exec('BEGIN');
      try {
        for (const q of qs) { const c = q.toSQL(); raw.prepare(c.sql).run(...norm(c.params)); }
        raw.exec('COMMIT');
      } catch (e) { raw.exec('ROLLBACK'); throw e; }
    },
  };
});

import { getDb, ejecutarTransaccion } from '@/db';
import { products, cloudLink, controlEquipo, equiposControl, controlIntentos, controlProducto } from '@/db/schema';
import { sentencia } from '@/features/restaurante/services/pedidos-sql';
import { buscarCompatibilidad, cargarControl, registrarResultado } from './services/controles-repo';
import { construirSentenciasRespuesta, leerRespuesta } from './lib/sync-controles-lib';

const aplicar = (r: ReturnType<typeof leerRespuesta>) =>
  ejecutarTransaccion(construirSentenciasRespuesta(r!).map((s) => sentencia(s.sql, s.params)));

let productoId = '';
beforeAll(async () => {
  const db = getDb();
  await db.insert(cloudLink).values({
    id: 1, companyId: 'e', serviceToken: 't', vinculadoAt: new Date(),
  });
  productoId = 'p-rc12';
  await db.insert(products).values({ id: productoId, nombre: 'Control Challenger RC-12', precio: 8000, stock: 5, createdAt: new Date() });
});

describe('controles en la caja', () => {
  test('cargar enlaza equipos, no duplica y busca sin tildes ni mayúsculas', async () => {
    const r1 = await cargarControl({ productId: productoId, equipos: 'Samsung LCD 32, LG LED\nChallenger 32D1' });
    expect(r1).toEqual({ enlacesNuevos: 3, equipos: 3 });
    const r2 = await cargarControl({ productId: productoId, equipos: 'samsung lcd 32' });
    expect(r2.enlacesNuevos).toBe(0);
    const res = await buscarCompatibilidad('Televisor SAMSUNG');
    expect(res.equipos).toHaveLength(0); // "tv" no está en el nombre: no inventa coincidencias
    const res2 = await buscarCompatibilidad('samsung lcd');
    expect(res2.equipos[0].equipo).toBe('Samsung LCD 32');
    expect(res2.equipos[0].controles[0]).toMatchObject({ nombre: 'Control Challenger RC-12', sirvio: 1, fallo: 0 });
    expect(res2.equipos[0].controles[0].tambienSirveA.sort()).toEqual(['Challenger 32D1', 'LG LED']);
  });

  test('crear un control nuevo lo deja en el inventario con categoría Controles', async () => {
    await cargarControl({ nombreNuevo: 'Control Sony RM-X', stock: 3, precio: 9000, equipos: 'Sony Bravia' });
    const [p] = await getDb().select().from(products).where(eq(products.nombre, 'Control Sony RM-X'));
    expect(p.stock).toBe(3);
    expect(p.categoriaId).not.toBeNull();
  });

  test('Le sirvió / No le sirvió suma en pantalla y ordena', async () => {
    const eq1 = (await buscarCompatibilidad('samsung lcd')).equipos[0];
    await cargarControl({ nombreNuevo: 'Control Samsung genérico', stock: 1, precio: 5000, equipos: 'Samsung LCD 32' });
    await registrarResultado(productoId, eq1.equipoId, true);
    const r = await registrarResultado(productoId, eq1.equipoId, true);
    expect(r).toEqual({ sirvio: 3, fallo: 0 });
    const gen = (await buscarCompatibilidad('samsung lcd')).equipos[0].controles.find((c) => c.nombre.includes('genérico'))!;
    await registrarResultado(gen.id, eq1.equipoId, false);
    await registrarResultado(gen.id, eq1.equipoId, false);
    const orden = (await buscarCompatibilidad('samsung lcd')).equipos[0].controles.map((c) => c.nombre);
    expect(orden[0]).toBe('Control Challenger RC-12');
    expect(orden[orden.length - 1]).toBe('Control Samsung genérico');
  });

  test('aplicar la respuesta de la web: counters, confirmados, borrados y módulo activo', async () => {
    const db = getDb();
    // La web confirma: equipo y enlace del RC-12 con sirvio 3 (1 carga + 2 intentos ya sumados allá)
    const intentos = await db.select().from(controlIntentos).where(eq(controlIntentos.productId, productoId));
    const resp = leerRespuesta({
      equipos: [{ nombre: 'Samsung LCD 32', nombre_norm: 'samsung lcd 32', marca: 'Samsung' }],
      enlaces: [{ product_id: productoId, equipo_norm: 'samsung lcd 32', sirvio: 3, fallo: 0 }],
      aceptados: { enlaces: [], intentos: intentos.map((i) => i.id), equipos: ['samsung lcd 32'] },
      habilitado: true,
    });
    await aplicar(resp);
    const eqs = await db.select().from(equiposControl);
    expect(eqs.find((e) => e.nombreNorm === 'samsung lcd 32')!.pendiente).toBe(false);
    // Enlace confirmado: base 3, y como sus intentos ya no están pendientes, no suma doble
    const sec = (await buscarCompatibilidad('samsung lcd')).equipos[0];
    expect(sec.controles.find((c) => c.id === productoId)).toMatchObject({ sirvio: 3, fallo: 0 });
    // Los otros enlaces seguían pendientes (nunca los vio la web): no se borran
    const pend = await db.select().from(controlEquipo).where(eq(controlEquipo.pendiente, true));
    expect(pend.length).toBeGreaterThan(0);
    expect((await db.select().from(cloudLink))[0].controlesActivo).toBe(true);
  });

  test('si la web ya no tiene un enlace confirmado, la caja lo quita; repetir la respuesta no cambia nada', async () => {
    const db = getDb();
    const resp = leerRespuesta({ equipos: [], enlaces: [], aceptados: { enlaces: [], intentos: [], equipos: [] }, habilitado: true });
    const antes = (await db.select().from(controlEquipo)).length;
    await aplicar(resp);
    const despues = (await db.select().from(controlEquipo)).length;
    expect(despues).toBe(antes - 1); // el enlace confirmado (RC-12 ↔ Samsung LCD 32) se fue
    await aplicar(resp);
    expect((await db.select().from(controlEquipo)).length).toBe(despues);
  });

  test('foto y mayorista bajan de la web, se ven en la búsqueda y la foto se limpia si la web la quita', async () => {
    const db = getDb();
    await cargarControl({ productId: productoId, equipos: 'Samsung LCD 32' }); // vuelve a enlazar
    const base = { equipos: [], enlaces: [], aceptados: { enlaces: [], intentos: [], equipos: [] }, habilitado: true };
    await aplicar(leerRespuesta({ ...base, productos: [{ id: productoId, imagen: 'https://x/a.jpg', mayorista: 7000 }, { id: 'no-existe', imagen: null, mayorista: 1 }] }));
    let c = (await buscarCompatibilidad('samsung lcd')).equipos[0].controles.find((x) => x.id === productoId)!;
    expect(c.mayorista).toBe(7000);
    expect(c.foto).toBeNull(); // aún no se descargó
    // El producto que la caja no tiene se ignora (no rompe la transacción)
    expect(await db.select().from(controlProducto).where(eq(controlProducto.productId, 'no-existe'))).toHaveLength(0);
    // Se descargó la foto reducida
    await db.update(controlProducto).set({ imagenData: 'data:image/jpeg;base64,AAA', imagenDe: 'https://x/a.jpg' }).where(eq(controlProducto.productId, productoId));
    c = (await buscarCompatibilidad('samsung lcd')).equipos[0].controles.find((x) => x.id === productoId)!;
    expect(c.foto).toBe('data:image/jpeg;base64,AAA');
    // Misma foto de nuevo: se conserva lo descargado
    await aplicar(leerRespuesta({ ...base, productos: [{ id: productoId, imagen: 'https://x/a.jpg', mayorista: 7500 }] }));
    c = (await buscarCompatibilidad('samsung lcd')).equipos[0].controles.find((x) => x.id === productoId)!;
    expect(c).toMatchObject({ foto: 'data:image/jpeg;base64,AAA', mayorista: 7500 });
    // La web quitó la foto: se limpia
    await aplicar(leerRespuesta({ ...base, productos: [{ id: productoId, imagen: null, mayorista: 7500 }] }));
    c = (await buscarCompatibilidad('samsung lcd')).equipos[0].controles.find((x) => x.id === productoId)!;
    expect(c.foto).toBeNull();
  });

  test('un control nuevo guarda precio de compra y de venta', async () => {
    await cargarControl({ nombreNuevo: 'Control LG Magic', stock: 2, costo: 3000, precio: 9000, equipos: 'LG Smart' });
    const [p] = await getDb().select().from(products).where(eq(products.nombre, 'Control LG Magic'));
    expect(p).toMatchObject({ costo: 3000, precio: 9000, stock: 2 });
  });

  test('leerRespuesta ignora filas rotas y rechaza lo que no es objeto', () => {
    expect(leerRespuesta(null)).toBeNull();
    const r = leerRespuesta({ equipos: [{ nombre: 5 }], enlaces: [{ product_id: 'x' }], aceptados: null })!;
    expect(r.equipos).toEqual([]);
    expect(r.enlaces).toEqual([]);
    expect(r.habilitado).toBe(false);
    expect(r.productos).toEqual([]);
  });
});
