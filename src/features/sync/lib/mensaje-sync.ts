/** Texto que la pestaña Nube muestra al terminar de sincronizar. Función pura. */

export interface ResumenSync {
  subidos: number;
  sinPendientes: boolean;
  bajados: number;
  quedan: { pendientes: number; esperando: number; detenidos: number; razon: string | null };
}

export function mensajeSync(r: ResumenSync): string {
  const base = r.sinPendientes ? 'Todo al día, no había nada por subir.' : `Subidos ${r.subidos} registros.`;
  const bajada = r.bajados > 0 ? ` Recibidos ${r.bajados} cambios de la web.` : '';
  const sinSubir = r.quedan.pendientes + r.quedan.detenidos;
  if (sinSubir === 0) return base + bajada;
  const razon = r.quedan.razon ? `: ${r.quedan.razon}` : '';
  const detenidos = r.quedan.detenidos > 0 ? ` (${r.quedan.detenidos} detenidos, no se reintentan solos)` : '';
  // Con algo por subir nunca se dice "todo al día".
  const inicio = r.subidos > 0 ? `Subidos ${r.subidos} registros. ` : '';
  return `${inicio}Quedaron ${sinSubir} sin subir${razon}${detenidos}.${bajada}`;
}
