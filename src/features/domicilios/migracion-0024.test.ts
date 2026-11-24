// PRP-033 · Fase 1: la migración 0024 reconstruye `pedidos` (mesa_id deja de
// ser obligatoria). Sobre una caja que YA tiene mesas, cuentas abiertas y
// cobradas, platos y comandas, debe conservarlo todo. Corre como sqlx: dentro
// de UNA transacción y con las llaves foráneas prendidas.
import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

interface BaseSqlite {
  exec(sql: string): void;
  prepare(sql: string): { run(...p: unknown[]): unknown; all(...p: unknown[]): Record<string, unknown>[] };
}
type ModuloSqlite = { DatabaseSync: new (ruta: string) => BaseSqlite };
const { DatabaseSync } = (process as unknown as { getBuiltinModule(m: string): ModuloSqlite }).getBuiltinModule('node:sqlite');

const dir = path.resolve(process.cwd(), 'src-tauri/migrations');
const archivos = fs.readdirSync(dir).filter((n) => n.endsWith('.sql')).sort();
const leer = (f: string) => fs.readFileSync(path.join(dir, f), 'utf8');

const FOTO = {
  pedidos: 'SELECT id, mesa_id, mesero_id, estado, venta_id, abierto_at, cerrado_at FROM pedidos ORDER BY id',
  items: 'SELECT * FROM pedido_items ORDER BY id',
  comandas: 'SELECT * FROM comandas ORDER BY id',
  ventas: 'SELECT id, total, mesa_nombre, propina FROM sales ORDER BY id',
};

function cajaConMesas(): BaseSqlite {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  for (const f of archivos.filter((n) => n < '0024')) db.exec(leer(f));
  db.exec(`
    INSERT INTO users (id, nombre, pin_hash, rol, created_at) VALUES ('u1', 'Juan', 'x', 'vendedor', 1);
    INSERT INTO mesas (id, nombre) VALUES ('m1', 'Mesa 1'), ('m2', 'Mesa 2'), ('m3', 'Mesa 3');
    INSERT INTO products (id, nombre, precio, created_at, maneja_stock) VALUES ('p1', 'Almuerzo', 14000, 1, 0);
    INSERT INTO sales (id, fecha, total, metodo_pago, mesa_nombre, propina) VALUES ('v1', 1, 14000, 'efectivo', 'Mesa 3', 1400);
    INSERT INTO pedidos (id, mesa_id, mesero_id, estado, abierto_at) VALUES ('ped1', 'm1', 'u1', 'abierto', 10);
    INSERT INTO pedidos (id, mesa_id, mesero_id, estado, abierto_at) VALUES ('ped2', 'm2', NULL, 'abierto', 20);
    INSERT INTO pedidos (id, mesa_id, mesero_id, estado, venta_id, abierto_at, cerrado_at) VALUES ('ped3', 'm3', 'u1', 'cobrado', 'v1', 5, 9);
    INSERT INTO comandas (id, pedido_id, tipo, texto, created_at) VALUES ('c1', 'ped1', 'nueva', '## MESA 1', 11);
    INSERT INTO pedido_items (id, pedido_id, product_id, cantidad, precio_unit, detalle, nota, estado, enviado_at, comanda_id, created_at)
      VALUES ('i1', 'ped1', 'p1', 2, 14000, 'Res', 'sin cebolla', 'enviado', 11, 'c1', 10),
             ('i2', 'ped1', 'p1', 1, 14000, NULL, NULL, 'borrador', NULL, NULL, 12),
             ('i3', 'ped2', 'p1', 1, 14000, NULL, NULL, 'borrador', NULL, NULL, 21),
             ('i4', 'ped3', 'p1', 1, 14000, NULL, NULL, 'enviado', 6, NULL, 5);
  `);
  return db;
}

const foto = (db: BaseSqlite) =>
  Object.fromEntries(Object.entries(FOTO).map(([k, q]) => [k, db.prepare(q).all()]));

describe('migración 0024 sobre una caja con mesas', () => {
  test('conserva cuentas, platos, comandas y ventas; el índice sigue', () => {
    const db = cajaConMesas();
    const antes = foto(db);
    db.exec('BEGIN');
    db.exec(leer('0024_domicilios.sql'));
    db.exec('COMMIT');

    expect(foto(db)).toEqual(antes);
    expect(db.prepare("SELECT DISTINCT tipo FROM pedidos").all()).toEqual([{ tipo: 'mesa' }]);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'pedidos_mesa_abierta'").all()).toHaveLength(1);

    // Una sola cuenta abierta por mesa (el índice sigue mandando).
    expect(() => db.exec("INSERT INTO pedidos (id, mesa_id, estado, abierto_at) VALUES ('ped4', 'm1', 'abierto', 30)")).toThrow(/UNIQUE/);
    // Dos domicilios abiertos a la vez (sin mesa) no chocan; un domicilio con mesa, o una mesa sin mesa, no se puede.
    db.exec(`INSERT INTO pedidos (id, mesa_id, estado, abierto_at, tipo) VALUES ('d1', NULL, 'abierto', 40, 'domicilio'), ('d2', NULL, 'abierto', 41, 'domicilio')`);
    expect(() => db.exec("INSERT INTO pedidos (id, mesa_id, estado, abierto_at, tipo) VALUES ('d3', 'm3', 'abierto', 42, 'domicilio')")).toThrow(/CHECK/);
    expect(() => db.exec("INSERT INTO pedidos (id, mesa_id, estado, abierto_at) VALUES ('d4', NULL, 'abierto', 43)")).toThrow(/CHECK/);
    // Las llaves foráneas de los hijos siguen vivas hacia la tabla nueva.
    expect(() => db.exec("INSERT INTO pedido_items (id, pedido_id, product_id, cantidad, precio_unit, created_at) VALUES ('i9', 'no-existe', 'p1', 1, 1, 1)")).toThrow(/FOREIGN KEY/);
  });

  test('si algo falla a mitad, la transacción no deja nada a medias', () => {
    const db = cajaConMesas();
    const antes = foto(db);
    db.exec('BEGIN');
    expect(() => db.exec(`${leer('0024_domicilios.sql')}\nSELECT * FROM tabla_que_no_existe;`)).toThrow();
    db.exec('ROLLBACK');
    expect(foto(db)).toEqual(antes);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'domicilios'").all()).toEqual([]);
  });
});
