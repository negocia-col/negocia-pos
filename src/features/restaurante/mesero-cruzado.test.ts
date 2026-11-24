// PRP-030 · Fase 5: casos que deben dar IDÉNTICO en la caja (TS) y en el
// servidor de meseros (Rust). El mismo archivo lo leen las pruebas de Rust
// (src-tauri/src/servidor_local/reglas.rs, comanda.rs y pin.rs).
import { describe, expect, test } from 'vitest';
import casos from '../../../src-tauri/src/servidor_local/casos_cruzados.json';
import { armarLinea, type GrupoOpciones, type Seleccion } from './lib/opciones';
import { armarComanda, type DatosComanda } from './lib/comanda';
import { verifyPin } from '@/features/auth/lib/pin';
import { rutaQr, direccionCorta } from './lib/meseros';

interface CasoLinea {
  caso: string;
  plato: { precio: number; textoDelDia?: string | null };
  grupos: GrupoOpciones[];
  sel: Seleccion;
  esperado: { precioUnit?: number; detalle?: string | null; error?: string };
}

describe('mismas reglas que el servidor de meseros (Rust)', () => {
  test.each(casos.lineas as CasoLinea[])('línea: $caso', (c) => {
    if (c.esperado.error) {
      expect(() => armarLinea(c.plato, c.grupos, c.sel)).toThrow(c.esperado.error);
    } else {
      expect(armarLinea(c.plato, c.grupos, c.sel)).toEqual({ precioUnit: c.esperado.precioUnit, detalle: c.esperado.detalle });
    }
  });

  test('"Almuerzo + Res +2000" está entre los casos', () => {
    expect(casos.lineas[0].esperado).toEqual({ precioUnit: 16000, detalle: 'Sopa de hoy: ajiaco · Ajiaco · Fríjol · Res (+$ 2.000)' });
  });

  test.each(casos.comandas)('comanda: $caso', (c) => {
    const d = c.datos as Omit<DatosComanda, 'fecha'> & { fechaMs: number };
    expect(armarComanda({ ...d, fecha: new Date(d.fechaMs) })).toBe(c.esperado);
  });

  test('el hash del PIN de los casos lo verifica pin.ts (y Rust lo verifica igual)', async () => {
    expect(await verifyPin(casos.pin.pin, casos.pin.hash)).toBe(true);
    expect(await verifyPin(casos.pin.otro, casos.pin.hash)).toBe(false);
  });
});

describe('QR de "Meseros: conectar celular"', () => {
  test('una celda negra = un cuadrito, con el margen blanco', () => {
    expect(rutaQr({ ancho: 2, celdas: '1001' }, 4)).toBe('M4 4h1v1h-1zM5 5h1v1h-1z');
    expect(() => rutaQr({ ancho: 3, celdas: '1' })).toThrow('incompleto');
    expect(direccionCorta('http://192.168.1.10:8787/')).toBe('192.168.1.10:8787');
  });
});
