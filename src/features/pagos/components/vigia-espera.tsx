// PRP-032 (ajuste del dueño): corre en toda la caja (no solo en Ventas). Cada
// 15 s: si una venta cumplió 5 min esperando su pago, suena UN tono corto (sin
// voz; una vez por venta, aunque la caja se reinicie), y cuenta cuántas pasaron
// los 10 min para que el botón "Pagos" se ponga rojo en cualquier pantalla.
import { useEffect } from 'react';
import { sonarTono } from '../lib/tono';
import { contarEsperando, tomarParaTono } from '../services/venta-esperando-repo';
import { marcarEsperando, usePagosStore } from '../store/pagos-store';

const CADA_MS = 15_000;

export function VigiaEspera() {
  const version = usePagosStore((s) => s.version);
  useEffect(() => {
    let vivo = true;
    async function mirar() {
      const ahora = Date.now();
      if ((await tomarParaTono(ahora)) > 0 && vivo) sonarTono();
      const c = await contarEsperando(ahora);
      if (vivo) marcarEsperando(c.cantidad, c.enAlerta);
    }
    void mirar().catch(() => undefined);
    const t = setInterval(() => void mirar().catch(() => undefined), CADA_MS);
    return () => {
      vivo = false;
      clearInterval(t);
    };
  }, [version]);
  return null;
}
