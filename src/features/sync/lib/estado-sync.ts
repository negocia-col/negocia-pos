/**
 * Último error de la subida a la nube, guardado en el equipo para poder avisar
 * cuando la nube se atrasa (la subida automática corre sin que nadie la mire).
 */

export const CLAVE_ESTADO_SYNC = 'negocia-sync-estado';

/** Mensaje cuando la caja no está conectada: NO es una falla que avisar. */
export const MENSAJE_NO_CONECTADA = 'Esta caja no está conectada a la nube.';

export interface ErrorSync {
  mensaje: string;
  /** Fecha ISO del fallo. */
  fecha: string;
}

/** Lo mínimo de localStorage que usamos (permite probar sin navegador). */
export interface Almacen {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

function almacenPorDefecto(): Almacen | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function guardarErrorSync(
  mensaje: string,
  fecha: Date = new Date(),
  almacen: Almacen | null = almacenPorDefecto()
): void {
  try {
    const e: ErrorSync = { mensaje, fecha: fecha.toISOString() };
    almacen?.setItem(CLAVE_ESTADO_SYNC, JSON.stringify(e));
  } catch {
    /* sin almacenamiento: el aviso es solo un extra */
  }
}

export function borrarErrorSync(almacen: Almacen | null = almacenPorDefecto()): void {
  try {
    almacen?.removeItem(CLAVE_ESTADO_SYNC);
  } catch {
    /* ignorar */
  }
}

export function leerErrorSync(almacen: Almacen | null = almacenPorDefecto()): ErrorSync | null {
  try {
    const crudo = almacen?.getItem(CLAVE_ESTADO_SYNC);
    if (!crudo) return null;
    const e = JSON.parse(crudo) as Partial<ErrorSync>;
    if (typeof e.mensaje !== 'string' || typeof e.fecha !== 'string') return null;
    return { mensaje: e.mensaje, fecha: e.fecha };
  } catch {
    return null;
  }
}
