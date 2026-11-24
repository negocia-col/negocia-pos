// PRP-030 · Fase 5: "Meseros en celular". El servidor vive en Rust
// (src-tauri/src/servidor_local/); aquí solo se guarda el interruptor y se le
// pide a Rust que se prenda/apague según lo guardado (tipo de negocio + interruptor).
import { invoke } from '@tauri-apps/api/core';
import { business } from '@/db/schema';
import { getDb, ejecutarTransaccion } from '@/db';
import { sentencia } from './pedidos-sql';
import type { CuadriculaQr } from '../lib/meseros';

export interface EstadoMeseros {
  activo: boolean;
  /** En palabras (ej: el puerto 8787 está ocupado). */
  error: string | null;
  /** false = esta versión de la caja no trae la página del mesero. */
  pagina: boolean;
}

export interface ConexionMeseros extends EstadoMeseros {
  url: string | null;
  ips: string[];
  qr: CuadriculaQr | null;
}

function enPalabras(e: unknown): Error {
  return new Error(typeof e === 'string' ? e : e instanceof Error ? e.message : String(e));
}

/** Prende o apaga el servidor según lo guardado. Fuera de Tauri (pruebas) no hace nada. */
export async function sincronizarMeseros(): Promise<EstadoMeseros> {
  try {
    return await invoke<EstadoMeseros>('meseros_sincronizar');
  } catch (e) {
    throw enPalabras(e);
  }
}

/** IP de este momento, QR y estado (para "Meseros: conectar celular"). */
export async function conexionMeseros(): Promise<ConexionMeseros> {
  try {
    return await invoke<ConexionMeseros>('meseros_conexion');
  } catch (e) {
    throw enPalabras(e);
  }
}

export async function obtenerMeserosCelular(): Promise<boolean> {
  const [f] = await getDb().select({ on: business.meserosCelular }).from(business).limit(1);
  return f?.on ?? false;
}

/** Guarda el interruptor (crea la fila del negocio si no existe) y aplica. */
export async function guardarMeserosCelular(prendido: boolean): Promise<EstadoMeseros> {
  const v = prendido ? 1 : 0;
  await ejecutarTransaccion([
    sentencia(
      "INSERT INTO business (nombre, meseros_celular) SELECT 'Mi Negocio', ? WHERE NOT EXISTS (SELECT 1 FROM business)",
      [v]
    ),
    sentencia('UPDATE business SET meseros_celular = ?', [v]),
  ]);
  return sincronizarMeseros();
}
