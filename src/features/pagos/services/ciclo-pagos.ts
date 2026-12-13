// PRP-032 · Fase 5b: una vuelta del motor de pagos y lo que pasa al registrar
// una venta. Sube lo pendiente, baja lo nuevo, cruza, avisa (pantalla y voz) y
// refresca la bandeja. Sin internet, bajar/subir lanzan SinConexion y el motor
// reintenta; lo local (cruce, ventas que siguen esperando) corre igual.
import { formatoCOP } from '@/shared/lib/format';
import { VENTANA_VENTA_MS } from '../lib/cruce-pagos';
import { clasificarLlegada, fraseLlegada, fraseVencida, plataEnVoz } from '../lib/espera-pagos';
import { hablar } from '../lib/hablar';
import { actualizarAviso, marcarCambio, mostrarAvisos, type AvisoPago } from '../store/pagos-store';
import { contarSinVentaHoy } from './bandeja-repo';
import { tomarVencidas } from './espera-repo';
import { correrCruce, tomarPorAnunciar, ventasConSaldo, type Asignacion } from './pagos-repo';
import { bajarPagos, subirAsignaciones } from './pagos-red';

const hora = (ms: number) => new Date(ms).toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' });

/** Avisa cada pago nuevo UNA vez: en pantalla y en voz. */
async function anunciarPagos(ahora: number, hechas: Asignacion[]): Promise<void> {
  const nuevos = await tomarPorAnunciar();
  const anunciados = new Set(nuevos.map((p) => p.id));
  // Pagos anunciados antes que el cruce acaba de asignar (llegó la venta después): el aviso lo dice.
  for (const h of hechas) {
    if (anunciados.has(h.pagoId)) continue;
    actualizarAviso(h.pagoId, h.enPartes
      ? 'Con el otro pago de la misma persona, la venta quedó completa'
      : 'Quedó asignado a la venta que acabas de registrar');
  }
  if (nuevos.length === 0) return;
  const ventas = await ventasConSaldo(ahora - 2 * VENTANA_VENTA_MS);
  const avisos: AvisoPago[] = [];
  for (const p of nuevos) {
    const llegada = clasificarLlegada(p, ventas);
    const asignado = p.asignado ? { ventaMonto: p.ventaMonto, pagosEnVenta: p.pagosEnVenta } : null;
    const pantalla = fraseLlegada(p, llegada, asignado, formatoCOP);
    avisos.push({ clave: p.id, pagoId: p.id, texto: pantalla.texto, tono: pantalla.tono, porAsignar: !p.asignado, at: ahora });
    hablar(fraseLlegada(p, llegada, asignado, plataEnVoz).texto);
  }
  mostrarAvisos(avisos);
}

/** Ventas que llevan 10 min esperando su transferencia: aviso suave, una vez, sin voz. */
async function avisarVencidas(ahora: number): Promise<void> {
  const vencidas = await tomarVencidas(ahora);
  mostrarAvisos(vencidas.map((v) => ({
    clave: `venta:${v.id}`, pagoId: null, texto: fraseVencida(v, formatoCOP, hora).texto, tono: 'suave', porAsignar: false, at: ahora,
  })));
}

/** Todo lo que no necesita internet: cruzar, avisar y refrescar la bandeja. */
export async function procesarLocal(ahora: number = Date.now()): Promise<Asignacion[]> {
  const hechas = await correrCruce(ahora);
  await anunciarPagos(ahora, hechas);
  await avisarVencidas(ahora);
  marcarCambio(await contarSinVentaHoy(new Date(ahora)));
  return hechas;
}

/** Una vuelta con internet. Lanza SinConexion si se cae a mitad (lo local ya quedó). */
export async function vueltaDePagos(token: string, ahora: number = Date.now()): Promise<void> {
  await subirAsignaciones(token);
  await bajarPagos(token, ahora);
  await procesarLocal(ahora);
  // Lo que el cruce acaba de asignar (y los domicilios liquidados que se enlazaron) sube ya.
  await subirAsignaciones(token);
}
