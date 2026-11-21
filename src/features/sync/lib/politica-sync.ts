/**
 * PRP-029 · Fase 5: tiempos y textos de la sincronización automática.
 * Funciones PURAS (sin base, sin red, sin reloj propio): se prueban solas.
 *
 * Pensado para locales SIN internet 24/7 (les comparten internet por la noche o
 * cada 2–3 días) y computadores lentos: con internet se revisa cada 2 min; sin
 * internet se espera cada vez más (30 s → 1 → 2 → 5 min, tope 5 min).
 */

const SEG = 1000;
const MIN = 60 * SEG;
const HORA = 60 * MIN;
const DIA = 24 * HORA;

/** Espera tras abrir el programa antes del primer intento (deja cargar la caja). */
export const ESPERA_INICIAL = 5 * SEG;
/** Con internet: cada cuánto se revisa si hay algo que subir o bajar. */
export const INTERVALO_CONECTADO = 2 * MIN;
/** Sin internet (o la nube falló): esperas crecientes. La última es el tope. */
export const ESPERAS_SIN_INTERNET = [30 * SEG, 1 * MIN, 2 * MIN, 5 * MIN] as const;
/** Si se está cobrando, se vuelve a mirar en este tiempo. */
export const ESPERA_CAJA_OCUPADA = 5 * SEG;
/** Si quedó más por bajar, la siguiente vuelta va casi de inmediato. */
export const ESPERA_HAY_MAS = 3 * SEG;
/** Carrito con productos tocado hace menos de esto = el cajero está cobrando. */
export const CARRITO_ACTIVO = 3 * MIN;
/** Días sin sincronizar con éxito para recordárselo (suave) al dueño. */
export const DIAS_RECORDATORIO = 3;

/** Espera antes del siguiente intento tras `fallos` fallos seguidos (1, 2, 3…). */
export function esperaSinInternet(fallos: number): number {
  const i = Math.min(Math.max(fallos, 1), ESPERAS_SIN_INTERNET.length) - 1;
  return ESPERAS_SIN_INTERNET[i];
}

/** ¿El cajero está cobrando? Un cobro en marcha, o un carrito con productos tocado hace poco. */
export function cajaOcupada(c: { cobrando: boolean; items: number; ultimoCambio: number }, ahora: number): boolean {
  return c.cobrando || (c.items > 0 && ahora - c.ultimoCambio < CARRITO_ACTIVO);
}

export type EstadoMotor = 'apagado' | 'esperando' | 'sincronizando' | 'al_dia' | 'sin_internet' | 'con_error';

export interface ProgresoSync {
  fase: 'subiendo' | 'bajando';
  hechos: number;
  /** Total a subir (null al bajar: no se sabe cuánto manda la web). */
  total: number | null;
}

/** Lo que muestran el encabezado y la pestaña Nube. */
export interface VistaSync {
  vinculada: boolean | null;
  estado: EstadoMotor;
  progreso: ProgresoSync | null;
  /** ms de la última sincronización exitosa. */
  ultimaExitosa: number | null;
  /** ms de cuando se conectó la caja a la nube. */
  vinculadoAt: number | null;
  pendientes: number;
  error: string | null;
  proximoIntento: number | null;
}

const miles = (n: number) => n.toLocaleString('es-CO');

/** "hace un momento", "hace 3 min", "hace 2 h", "hace 1 día", "hace 3 días". */
export function haceCuanto(desde: number, ahora: number): string {
  const d = Math.max(0, ahora - desde);
  if (d < MIN) return 'hace un momento';
  if (d < HORA) return `hace ${Math.floor(d / MIN)} min`;
  if (d < DIA) return `hace ${Math.floor(d / HORA)} h`;
  const dias = Math.floor(d / DIA);
  return `hace ${dias} día${dias === 1 ? '' : 's'}`;
}

/** "en 30 s", "en 2 min". */
export function enCuanto(cuando: number, ahora: number): string {
  const d = Math.max(0, cuando - ahora);
  if (d < MIN) return `en ${Math.max(1, Math.round(d / SEG))} s`;
  return `en ${Math.round(d / MIN)} min`;
}

export function porcentaje(p: ProgresoSync | null): number | null {
  if (!p || p.fase !== 'subiendo' || !p.total) return null;
  return Math.min(100, Math.floor((p.hechos / p.total) * 100));
}

export type Tono = 'ok' | 'trabajando' | 'quieto' | 'aviso';

export interface VistaIndicador {
  /** Texto completo (globo y pantallas anchas). */
  texto: string;
  /** Versión corta (≤ 12 caracteres, salvo el % de progreso) para pantallas angostas. */
  corto: string;
  tono: Tono;
}

/** Texto del encabezado. null = no se muestra nada (caja sin nube). */
export function textoIndicador(s: VistaSync, ahora: number): VistaIndicador | null {
  if (!s.vinculada || s.estado === 'apagado') return null;
  const pend = s.pendientes > 0 ? ` · ${miles(s.pendientes)} pendientes` : '';
  const sinSubir = `${miles(s.pendientes)} sin subir`;
  switch (s.estado) {
    case 'sincronizando': {
      const pct = porcentaje(s.progreso);
      const t = pct === null ? 'Sincronizando…' : `Sincronizando… ${pct}%`;
      return { texto: t, corto: pct === null ? 'Sincroniza…' : `Subiendo ${pct}%`, tono: 'trabajando' };
    }
    case 'sin_internet':
      return { texto: `Sin internet${pend}`, corto: 'Sin internet', tono: 'quieto' };
    case 'con_error':
      return {
        texto: `Sin sincronizar${pend}`,
        corto: s.pendientes > 0 ? sinSubir : 'Reintentando',
        tono: 'aviso',
      };
    case 'al_dia': {
      const hace = s.ultimaExitosa ? haceCuanto(s.ultimaExitosa, ahora) : 'hace un momento';
      if (s.pendientes > 0) return { texto: `Sincronizado ${hace} · ${sinSubir}`, corto: sinSubir, tono: 'aviso' };
      return { texto: `Al día ${hace}`, corto: 'Al día', tono: 'ok' };
    }
    default:
      return { texto: 'Conectando con la nube…', corto: 'Conectando…', tono: 'trabajando' };
  }
}

/** Línea completa de la pestaña Nube. */
export function lineaNube(s: VistaSync, ahora: number): string {
  const ultima = s.ultimaExitosa ? `Última sincronización ${haceCuanto(s.ultimaExitosa, ahora)}.` : 'Aún no se ha sincronizado.';
  const proximo = s.proximoIntento ? ` Próximo intento ${enCuanto(s.proximoIntento, ahora)}.` : '';
  switch (s.estado) {
    case 'sincronizando': {
      const p = s.progreso;
      if (p?.fase === 'subiendo' && p.total) {
        return `Subiendo ${miles(Math.min(p.hechos, p.total))} de ${miles(p.total)} (${porcentaje(p)}%)…`;
      }
      if (p?.fase === 'bajando') {
        return p.hechos > 0 ? `Recibiendo cambios de la web… ${miles(p.hechos)} recibidos.` : 'Recibiendo cambios de la web…';
      }
      return 'Revisando qué hay por subir…';
    }
    case 'sin_internet': {
      const desde = s.ultimaExitosa ? ` desde ${haceCuanto(s.ultimaExitosa, ahora)}` : '';
      return `Sin internet${desde}. Las ventas quedan guardadas en este computador y se suben solas al conectar.${proximo}`;
    }
    case 'con_error':
      return `No se pudo sincronizar${s.error ? `: ${s.error}` : ''}. Se reintenta solo. ${ultima}${proximo}`;
    case 'al_dia':
      return s.pendientes > 0 ? `${ultima} Quedan ${miles(s.pendientes)} sin subir.` : `Al día. ${ultima}`;
    default:
      return 'Conectando con la nube…';
  }
}

/** Días completos sin sincronizar con éxito (desde el vínculo si nunca lo hizo). */
export function diasSinSincronizar(s: VistaSync, ahora: number): number {
  const desde = s.ultimaExitosa ?? s.vinculadoAt;
  if (!desde) return 0;
  return Math.floor(Math.max(0, ahora - desde) / DIA);
}

/** ¿Mostrar el recordatorio suave al dueño? (3+ días sin sincronizar). */
export function necesitaRecordatorio(s: VistaSync, ahora: number): boolean {
  if (!s.vinculada || s.estado === 'apagado' || s.estado === 'sincronizando') return false;
  return diasSinSincronizar(s, ahora) >= DIAS_RECORDATORIO;
}

/** Día local "AAAA-MM-DD" (para descartar el recordatorio por el día). */
export function diaLocal(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
