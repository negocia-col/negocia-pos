/** Lo mínimo del crédito de la venta que hace falta para ajustar la deuda. */
export interface CreditoDeVenta {
  saldo: number;
}

/** Cuánto baja la deuda por una devolución. */
export interface AjusteCredito {
  /** Lo que realmente se resta de `saldo` y de `montoTotal`. */
  aplicado: number;
  /**
   * Parte de lo devuelto que NO se resta de ningún lado porque el cliente ya la
   * había pagado (lo devuelto superó el saldo). Hoy no se registra ni se
   * reembolsa en el sistema: es plata a devolverle al cliente por fuera.
   */
  excedente: number;
  saldoFinal: number;
  /** El crédito queda saldado (saldo <= 0.001). */
  saldado: boolean;
}

/**
 * Ajuste de la deuda de una venta fiada cuando se devuelve mercancía.
 * aplicado = min(valor devuelto, saldo actual). Se resta igual de `saldo` y de
 * `montoTotal`, así `montoTotal - saldo` (lo pagado, como lo calcula la web)
 * no cambia. Devuelve null si la venta no tiene crédito o no hay valor devuelto.
 */
export function calcularAjusteCredito(
  valorDevuelto: number,
  credito: CreditoDeVenta | null
): AjusteCredito | null {
  if (!credito || !(valorDevuelto > 0)) return null;
  const aplicado = Math.min(valorDevuelto, Math.max(0, credito.saldo));
  const saldoFinal = Math.max(0, credito.saldo - aplicado);
  return {
    aplicado,
    excedente: valorDevuelto - aplicado,
    saldoFinal,
    saldado: saldoFinal <= 0.001,
  };
}
