// PRP-029 · Fase 6: el recibo que baja de la web, contra una base SQLite REAL en
// memoria con las migraciones de verdad (mismo arnés que bajada.test.ts).
import { beforeEach, describe, expect, test, vi } from 'vitest';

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
      if (method === 'run') {
        st.run(...norm(params));
        return { rows: [] };
      }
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
        for (const q of qs) {
          const c = q.toSQL();
          raw.prepare(c.sql).run(...norm(c.params));
        }
        raw.exec('COMMIT');
      } catch (e) {
        raw.exec('ROLLBACK');
        throw e;
      }
    },
  };
});

vi.mock('@tauri-apps/plugin-http', () => ({ fetch: vi.fn() }));

import { getDb } from '@/db';
import { business, cloudLink } from '@/db/schema';
import { guardarNegocio } from '@/features/negocio/services/business-repo';
import { leerMarcaRecibo, obtenerEstadoRecibo } from '@/features/negocio/services/recibo-repo';
import type { ReciboWeb } from '@/features/negocio/lib/formato-recibo';
import { aplicarRecibo, leerBloqueRecibo, type Sembrador } from './sync-recibo';

const VACIO: ReciboWeb = {
  header: ['', '', '', '', ''],
  footer: ['', '', '', '', ''],
  headerBig: [false, false, false, false, false],
  footerBig: [false, false, false, false, false],
  logo: null,
};
const WEB: ReciboWeb = {
  header: ['VARIEDADES EXPRESS', 'NIT 900.1', '', '', ''],
  footer: ['Gracias', 'Vuelva pronto', '', '', 'No se aceptan cambios'],
  headerBig: [true, false, false, false, false],
  footerBig: [false, true, false, false, false],
  logo: 'data:image/png;base64,AAA',
};

/** Sembrador falso: responde como la web (acepta) y anota lo que recibió. */
function sembradorQueAcepta() {
  const recibidos: ReciboWeb[] = [];
  const fn: Sembrador = async (config) => {
    recibidos.push(config);
    return { sembrado: true, marca: 'h-sembrado', config };
  };
  return { fn, recibidos };
}
const sembradorQueNoDebeLlamarse: Sembrador = async () => {
  throw new Error('no debía sembrar');
};

async function vincular() {
  await getDb().delete(cloudLink);
  await getDb().insert(cloudLink).values({
    id: 1, companyId: 'empresa', companyName: 'Variedades Express', serviceToken: 't', vinculadoAt: new Date(), ultimaSync: null,
  });
}

beforeEach(async () => {
  await getDb().delete(business);
  await vincular();
});

describe('recibo único: la caja imprime con el formato de la web', () => {
  test('caja sin nube sigue con su formato local', async () => {
    await getDb().delete(cloudLink);
    await guardarNegocio({
      nombre: 'Tienda Marta', nit: null, direccion: null, telefono: null, logo: null,
      recibo: { arriba: ['TIENDA MARTA', 'Cra 7'], abajo: ['Gracias vecino'] },
    });
    const e = await obtenerEstadoRecibo();
    expect(e.vinculada).toBe(false);
    expect(e.formato.origen).toBe('local');
    expect(e.formato.encabezado.map((r) => r.texto)).toEqual(['TIENDA MARTA', 'Cra 7']);
    expect(e.formato.pie.map((r) => r.texto)).toEqual(['Gracias vecino']);
  });

  test('vinculada sin haber bajado nada: imprime con lo local (nunca vacío)', async () => {
    const e = await obtenerEstadoRecibo();
    expect(e.vinculada).toBe(true);
    expect(e.formato.origen).toBe('local');
    expect(e.formato.encabezado.length).toBeGreaterThan(0);
    expect(await leerMarcaRecibo()).toBe('');
  });

  test('aplica el recibo que baja y arma los 5+5 renglones con la letra grande', async () => {
    const bloque = leerBloqueRecibo({ marca: 'h1', config: WEB, sembrable: false });
    expect(await aplicarRecibo(bloque, sembradorQueNoDebeLlamarse)).toBe('aplicado');
    expect(await leerMarcaRecibo()).toBe('h1');
    const f = (await obtenerEstadoRecibo()).formato;
    expect(f.origen).toBe('web');
    expect(f.logo).toBe(WEB.logo);
    expect(f.encabezado).toEqual([
      { texto: 'VARIEDADES EXPRESS', estilo: 'grande' },
      { texto: 'NIT 900.1', estilo: 'normal' },
    ]);
    expect(f.pie).toEqual([
      { texto: 'Gracias', estilo: 'chico' },
      { texto: 'Vuelva pronto', estilo: 'grande' },
      { texto: 'No se aceptan cambios', estilo: 'chico' },
    ]);
  });

  test('no re-aplica si no cambió (y sin bloque no toca nada)', async () => {
    await aplicarRecibo(leerBloqueRecibo({ marca: 'h1', config: WEB, sembrable: false }), sembradorQueNoDebeLlamarse);
    // Misma huella con otro contenido: no se vuelve a escribir.
    const otro = { ...WEB, header: ['OTRO', '', '', '', ''] };
    expect(await aplicarRecibo({ marca: 'h1', config: otro, sembrable: false }, sembradorQueNoDebeLlamarse)).toBe('sin-cambio');
    expect(await aplicarRecibo(null, sembradorQueNoDebeLlamarse)).toBe('sin-cambio');
    expect((await obtenerEstadoRecibo()).formato.encabezado[0].texto).toBe('VARIEDADES EXPRESS');
    // Huella nueva: ahora sí.
    expect(await aplicarRecibo({ marca: 'h2', config: otro, sembrable: false }, sembradorQueNoDebeLlamarse)).toBe('aplicado');
    expect((await obtenerEstadoRecibo()).formato.encabezado[0].texto).toBe('OTRO');
  });

  test('siembra: web vacía y caja con datos → sube el suyo convertido, una sola vez', async () => {
    await guardarNegocio({
      nombre: 'Variedades Express', nit: '900.123', direccion: 'Cra 7 # 12-34', telefono: '310 123',
      logo: 'data:image/png;base64,BBB', recibo: { arriba: ['', '', '', '', ''], abajo: ['Gracias', '', ''] },
    });
    const s = sembradorQueAcepta();
    expect(await aplicarRecibo({ marca: 'h-vacio', config: VACIO, sembrable: true }, s.fn)).toBe('sembrado');
    expect(s.recibidos).toHaveLength(1);
    expect(s.recibidos[0].header).toEqual(['Variedades Express', 'NIT 900.123', 'Cra 7 # 12-34', 'Tel. 310 123', '']);
    expect(s.recibidos[0].headerBig[0]).toBe(true);
    expect(s.recibidos[0].footer).toEqual(['Gracias', '', '', '', '']);
    expect(s.recibidos[0].logo).toBe('data:image/png;base64,BBB');
    expect(await leerMarcaRecibo()).toBe('h-sembrado');
    // La siguiente bajada ya no trae bloque (la huella coincide): no se vuelve a sembrar.
    expect(await aplicarRecibo({ marca: 'h-sembrado', config: VACIO, sembrable: true }, s.fn)).toBe('sin-cambio');
    expect(s.recibidos).toHaveLength(1);
    expect((await obtenerEstadoRecibo()).formato.origen).toBe('web');
  });

  test('si la web ya tiene formato, gana la web (no siembra)', async () => {
    await guardarNegocio({
      nombre: 'Caja', nit: '1', direccion: null, telefono: null, logo: null,
      recibo: { arriba: ['CAJA LOCAL', '', '', '', ''], abajo: ['', '', ''] },
    });
    expect(await aplicarRecibo({ marca: 'h1', config: WEB, sembrable: true }, sembradorQueNoDebeLlamarse)).toBe('aplicado');
    expect(await aplicarRecibo({ marca: 'h2', config: VACIO, sembrable: false }, sembradorQueNoDebeLlamarse)).toBe('aplicado');
    // Vaciado a propósito en la web (ya definido): imprime el nombre de la empresa, no lo local.
    const f = (await obtenerEstadoRecibo()).formato;
    expect(f.origen).toBe('web');
    expect(f.encabezado).toEqual([{ texto: 'Variedades Express', estilo: 'titulo' }]);
    expect(f.pie[0].texto).toBe('¡Gracias por su compra!');
  });

  test('web vacía pero la caja no tiene nada: no siembra y guarda el de la web', async () => {
    expect(await aplicarRecibo({ marca: 'h-vacio', config: VACIO, sembrable: true }, sembradorQueNoDebeLlamarse)).toBe('aplicado');
    expect(await leerMarcaRecibo()).toBe('h-vacio');
  });

  test('sin internet a mitad de la siembra: no guarda nada y reintenta la próxima vez', async () => {
    await guardarNegocio({
      nombre: 'Tienda', nit: null, direccion: null, telefono: null, logo: null,
      recibo: { arriba: ['TIENDA', '', '', '', ''], abajo: ['', '', ''] },
    });
    const falla: Sembrador = async () => {
      throw new Error('sin internet');
    };
    await expect(aplicarRecibo({ marca: 'h-vacio', config: VACIO, sembrable: true }, falla)).rejects.toThrow();
    expect(await leerMarcaRecibo()).toBe('');
    expect((await obtenerEstadoRecibo()).formato.encabezado[0].texto).toBe('TIENDA');
  });

  test('al desvincular vuelve al formato local', async () => {
    await aplicarRecibo({ marca: 'h1', config: WEB, sembrable: false }, sembradorQueNoDebeLlamarse);
    await getDb().delete(cloudLink);
    expect((await obtenerEstadoRecibo()).formato.origen).toBe('local');
  });

  test('un bloque mal formado se ignora', () => {
    expect(leerBloqueRecibo(null)).toBeNull();
    expect(leerBloqueRecibo({ marca: '', config: WEB })).toBeNull();
    expect(leerBloqueRecibo({ marca: 'x', config: 'nada' })).toBeNull();
  });
});
