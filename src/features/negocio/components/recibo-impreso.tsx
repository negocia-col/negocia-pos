import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import type { EstiloRenglon, FormatoRecibo, Renglon } from '../lib/formato-recibo';
import { obtenerEstadoRecibo, type EstadoRecibo } from '../services/recibo-repo';

/**
 * PRP-029 · Fase 6 — encabezado y pie del recibo con las MISMAS medidas que el
 * recibo de la web (PrintReceiptModal): logo de hasta 40 mm, renglones
 * centrados, letra grande 22 px en negrita. Lo usan el recibo de venta, la
 * vista previa de la pestaña Negocio, la cotización y el reporte.
 */

const ESTILOS: Record<EstiloRenglon, CSSProperties> = {
  grande: { fontSize: '22px', fontWeight: 'bold', lineHeight: 1.1 },
  titulo: { fontSize: '16px', fontWeight: 'bold', lineHeight: 1.2 },
  normal: { fontSize: '11px', lineHeight: 1.4 },
  chico: { fontSize: '10px', lineHeight: 1.4 },
};

function Renglones({ renglones, pie }: { renglones: Renglon[]; pie?: boolean }) {
  return (
    <>
      {renglones.map((r, i) => (
        <div
          key={i}
          style={{
            ...ESTILOS[r.estilo],
            textAlign: 'center',
            overflowWrap: 'anywhere',
            ...(pie ? { marginTop: i === 0 ? '6px' : '2px' } : { marginBottom: '2px' }),
          }}
        >
          {r.texto}
        </div>
      ))}
    </>
  );
}

export function EncabezadoRecibo({ formato }: { formato: FormatoRecibo }) {
  return (
    <>
      {formato.logo && (
        <img
          src={formato.logo}
          alt=""
          style={{ display: 'block', maxWidth: '100%', maxHeight: '40mm', margin: '0 auto 4px', objectFit: 'contain' }}
        />
      )}
      <Renglones renglones={formato.encabezado} />
    </>
  );
}

export function PieRecibo({ formato }: { formato: FormatoRecibo }) {
  return <Renglones renglones={formato.pie} pie />;
}

/** Línea punteada del recibo (igual que la web). */
export function Divisor() {
  return <div style={{ borderTop: '1px dashed #000', margin: '6px 0' }} />;
}

/**
 * Formato vigente para imprimir. Mientras carga devuelve null (el recibo
 * espera un instante); si la lectura falla, recibo-repo ya cae al local.
 */
export function useEstadoRecibo(recargar = 0): EstadoRecibo | null {
  const [estado, setEstado] = useState<EstadoRecibo | null>(null);
  useEffect(() => {
    let vivo = true;
    obtenerEstadoRecibo()
      .then((e) => vivo && setEstado(e))
      .catch(() => undefined);
    return () => {
      vivo = false;
    };
  }, [recargar]);
  return estado;
}
