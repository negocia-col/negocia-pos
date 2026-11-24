// PRP-033 · Fase 1: reglas puras de los domicilios (sin base de datos).
// Plata del domicilio, cambio, a quién le pertenece el valor del domicilio y
// el cuadre de un domiciliario. Lo usan la pantalla, el repo y los tests.
import { horaColombia } from '@/features/restaurante/lib/comanda';

export type TipoDomiciliario = 'fijo' | 'externo';
export type ValorDomicilioDe = 'negocio' | 'domiciliario';
export type FormaPagoDomicilio = 'efectivo' | 'transferencia';
export type EstadoDomicilio = 'preparando' | 'en_calle' | 'entregado' | 'no_entregado' | 'liquidado' | 'anulado';

export const MAX_TEXTO = 160;

export const ETIQUETA_ESTADO: Record<EstadoDomicilio, string> = {
  preparando: 'Preparando',
  en_calle: 'En la calle',
  entregado: 'Entregado',
  no_entregado: 'No entregado',
  liquidado: 'Liquidado',
  anulado: 'Anulado',
};

/** Fijo (empleado) → el valor del domicilio es del negocio; externo → del domiciliario. */
export const valorDomicilioDe = (tipo: TipoDomiciliario): ValorDomicilioDe =>
  tipo === 'fijo' ? 'negocio' : 'domiciliario';

/** Texto de un campo del domicilio: sin espacios repetidos; vacío = null. */
export function limpiarTexto(t: string | null | undefined): string | null {
  const limpio = t?.trim().replace(/\s+/g, ' ');
  return limpio ? limpio.slice(0, MAX_TEXTO) : null;
}

/** Teléfono: solo dígitos (y un + inicial). Se busca y se guarda así. */
export function limpiarTelefono(t: string): string {
  const s = t.trim();
  return (s.startsWith('+') ? '+' : '') + s.replace(/\D/g, '');
}

/** Valor en pesos: entero ≥ 0. */
export function validarPesos(valor: number, que: string): number {
  if (!Number.isFinite(valor) || valor < 0 || !Number.isInteger(valor)) {
    throw new Error(`${que} debe ser un valor en pesos, sin decimales.`);
  }
  return valor;
}

export interface DatosEntrega {
  nombre: string;
  telefono: string;
  direccion: string;
  indicaciones?: string | null;
}

/** Nombre, teléfono y dirección obligatorios; lanza el error en palabras. */
export function validarEntrega(d: DatosEntrega): Required<DatosEntrega> {
  const nombre = limpiarTexto(d.nombre);
  const telefono = limpiarTelefono(d.telefono);
  const direccion = limpiarTexto(d.direccion);
  if (!nombre) throw new Error('Escribe el nombre del cliente.');
  if (telefono.replace('+', '').length < 7) throw new Error('Escribe el teléfono del cliente (mínimo 7 dígitos).');
  if (!direccion) throw new Error('Escribe la dirección de entrega.');
  return { nombre, telefono, direccion, indicaciones: limpiarTexto(d.indicaciones) };
}

/** Lo que paga el cliente: los platos más el valor del domicilio. */
export const totalACobrar = (subtotal: number, valorDomicilio: number): number => subtotal + valorDomicilio;

/**
 * Cambio que debe llevar el domiciliario. null = no aplica (transferencia o
 * paga exacto sin decirlo). Lanza error si "paga con" no alcanza.
 */
export function calcularCambio(total: number, pagaCon: number | null): number | null {
  if (pagaCon === null) return null;
  validarPesos(pagaCon, '"Paga con"');
  if (pagaCon < total) throw new Error('"Paga con" no alcanza para el total del domicilio.');
  return pagaCon - total;
}

/** "DOMICILIO · María · 12:41": el encabezado de la comanda (va en lugar de la mesa). */
export function encabezadoDomicilio(nombre: string, fecha: Date): string {
  const hora = horaColombia(fecha).split(' · ')[0];
  return `DOMICILIO · ${nombre.trim().split(/\s+/)[0] ?? nombre} · ${hora}`;
}

/** Un domicilio ya terminado (liquidado o anulado), tal como entra al cuadre. */
export interface DomicilioParaCuadre {
  estado: EstadoDomicilio;
  formaPago: FormaPagoDomicilio;
  baseCambio: number;
  /** Lo que se cobró en platos (el total de la venta). 0 si no se entregó. */
  subtotal: number;
  valorDomicilio: number;
  valorDomicilioDe: ValorDomicilioDe | null;
  /** La transferencia tiene un pago del confirmador detrás (PRP-032). */
  pagoConfirmado: boolean;
}

export interface Cuadre {
  domicilios: number;
  base: number;
  efectivoCobrado: number;
  /** Lo que se le paga al domiciliario externo (sus valores de domicilio). */
  pagoDomiciliario: number;
  /** base + efectivo cobrado − pago al domiciliario. */
  efectivoEsperado: number;
  /** Cobrado por transferencia (no es plata en su mano). */
  transferencias: number;
  transferenciasSinConfirmar: number;
}

/**
 * El cuadre de un domiciliario. Solo los liquidados cobraron; un anulado (no
 * entregado) solo devuelve su base. Al externo se le paga el valor de cada
 * domicilio que ENTREGÓ (efectivo o transferencia); al fijo, nada: es del negocio.
 */
export function calcularCuadre(ds: DomicilioParaCuadre[]): Cuadre {
  const c: Cuadre = {
    domicilios: ds.length, base: 0, efectivoCobrado: 0, pagoDomiciliario: 0,
    efectivoEsperado: 0, transferencias: 0, transferenciasSinConfirmar: 0,
  };
  for (const d of ds) {
    c.base += d.baseCambio;
    if (d.estado !== 'liquidado') continue;
    const cobrado = totalACobrar(d.subtotal, d.valorDomicilio);
    if (d.formaPago === 'efectivo') c.efectivoCobrado += cobrado;
    else {
      c.transferencias += cobrado;
      if (!d.pagoConfirmado) c.transferenciasSinConfirmar += 1;
    }
    if (d.valorDomicilioDe === 'domiciliario') c.pagoDomiciliario += d.valorDomicilio;
  }
  c.efectivoEsperado = c.base + c.efectivoCobrado - c.pagoDomiciliario;
  return c;
}

/** Valor del domicilio que suma en ventas y utilidad: solo si es del negocio (fijo). */
export const valorDelNegocio = (v: { valorDomicilio?: number | null; valorDomicilioDe?: string | null }): number =>
  v.valorDomicilioDe === 'negocio' ? v.valorDomicilio ?? 0 : 0;
