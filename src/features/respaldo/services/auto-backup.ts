import { invoke } from '@tauri-apps/api/core';
import { respaldarBaseDatos } from '@/db';

/**
 * Respaldo automático diario: una copia silenciosa de toda la base dentro de
 * los datos de la app (se conservan las últimas 7). Corre al abrir el programa;
 * si el de hoy ya existe no hace nada. Nunca molesta al cajero: los errores
 * se ignoran (el respaldo manual a USB sigue disponible en la pestaña Respaldo).
 */
export async function respaldoAutomatico(): Promise<void> {
  const destino = await invoke<string | null>('preparar_respaldo_auto');
  if (destino) await respaldarBaseDatos(destino);
}

export interface RespaldoAuto {
  nombre: string;
  bytes: number;
}

/** Lista los respaldos automáticos existentes (recientes primero). */
export async function listarRespaldosAuto(): Promise<RespaldoAuto[]> {
  const filas = await invoke<[string, number][]>('listar_respaldos_auto');
  return filas.map(([nombre, bytes]) => ({ nombre, bytes }));
}

/** Abre la carpeta de respaldos automáticos en el explorador del sistema. */
export async function abrirCarpetaRespaldos(): Promise<void> {
  await invoke('abrir_carpeta_respaldos');
}
