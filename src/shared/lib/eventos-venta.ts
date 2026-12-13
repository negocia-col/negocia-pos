/**
 * Aviso de "se registró una venta" para quien le interese (PRP-032: el cruce
 * de pagos recibidos corre también en esta dirección). Así ventas no depende
 * de pagos. Un oyente que falla no afecta la venta, que ya quedó guardada.
 */
type Oyente = (ventaId: string) => void;

const oyentes = new Set<Oyente>();

/** Escucha las ventas registradas. Devuelve cómo dejar de escuchar. */
export function alRegistrarVenta(oyente: Oyente): () => void {
  oyentes.add(oyente);
  return () => oyentes.delete(oyente);
}

export function avisarVentaRegistrada(ventaId: string): void {
  for (const o of oyentes) {
    try {
      o(ventaId);
    } catch {
      // La venta ya está guardada: un oyente roto no la tumba.
    }
  }
}
