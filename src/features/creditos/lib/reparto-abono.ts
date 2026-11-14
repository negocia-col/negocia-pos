/** Lo mínimo de un crédito activo que hace falta para repartir un abono. */
export interface CreditoActivo {
  id: string;
  saldo: number;
}

/** Porción de un abono que se aplica a un crédito. */
export interface PorcionAbono {
  creditId: string;
  aplicar: number;
}

/**
 * Reparte un abono entre los créditos activos, pagando primero los más viejos.
 * Los créditos deben llegar ya ordenados del más viejo al más nuevo.
 * Lanza error si el monto no es positivo o si supera la deuda total
 * (con 1 centavo de tolerancia solo para ruido de floats).
 */
export function repartirAbono(monto: number, activos: CreditoActivo[]): PorcionAbono[] {
  if (!Number.isFinite(monto) || monto <= 0) throw new Error('El abono debe ser mayor a cero');

  const saldoTotal = activos.reduce((a, c) => a + c.saldo, 0);
  if (monto > saldoTotal + 0.01) throw new Error('El abono supera la deuda del cliente');

  const porciones: PorcionAbono[] = [];
  let restante = monto;
  for (const c of activos) {
    if (restante <= 0) break;
    // Un crédito "activo" con saldo 0 (o negativo) no recibe porción: no genera abono de $0.
    if (c.saldo <= 0) continue;
    const aplicar = Math.min(restante, c.saldo);
    porciones.push({ creditId: c.id, aplicar });
    restante -= aplicar;
  }
  return porciones;
}
