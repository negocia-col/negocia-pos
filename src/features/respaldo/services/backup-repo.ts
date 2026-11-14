import { save, open } from '@tauri-apps/plugin-dialog';
import { invoke } from '@tauri-apps/api/core';
import { respaldarBaseDatos, cerrarBaseDatos } from '@/db';

/** Nombre de archivo sugerido con fecha y hora, para no pisar respaldos anteriores. */
function nombreSugerido(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `Respaldo NegocIA ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(
    d.getHours()
  )}${p(d.getMinutes())}.db`;
}

/**
 * Pide al usuario dónde guardar (ideal una USB) y crea una copia completa de la base.
 * Devuelve la ruta donde quedó el respaldo, o null si el usuario canceló.
 */
export async function crearRespaldo(): Promise<string | null> {
  const destino = await save({
    title: 'Guardar respaldo de NegocIA',
    defaultPath: nombreSugerido(),
    filters: [{ name: 'Respaldo NegocIA', extensions: ['db'] }],
  });
  if (!destino) return null;
  // VACUUM INTO falla si el archivo ya existe: lo quitamos antes (el usuario ya confirmó reemplazar).
  await invoke('borrar_archivo', { ruta: destino });
  await respaldarBaseDatos(destino);
  // El respaldo sale del equipo (USB): se le quita la conexión con la nube
  // (token en claro). Si no se pudo limpiar, no dejamos un respaldo con el token.
  try {
    await invoke('limpiar_respaldo', { ruta: destino });
  } catch (e) {
    await invoke('borrar_archivo', { ruta: destino }).catch(() => {});
    throw e;
  }
  return destino;
}

/**
 * Pide un archivo de respaldo, reemplaza la base actual y reinicia el programa.
 * Devuelve false si el usuario canceló la selección.
 */
export async function restaurarRespaldo(): Promise<boolean> {
  const origen = await open({
    title: 'Elegir respaldo para restaurar',
    multiple: false,
    directory: false,
    filters: [{ name: 'Respaldo NegocIA', extensions: ['db'] }],
  });
  if (!origen || typeof origen !== 'string') return false;
  // Verificamos el archivo ANTES de cerrar la base: si no sirve, no perdemos nada.
  await invoke('verificar_respaldo', { origen });
  await cerrarBaseDatos();
  await invoke('restaurar_db', { origen });
  await invoke('reiniciar_app');
  return true;
}
