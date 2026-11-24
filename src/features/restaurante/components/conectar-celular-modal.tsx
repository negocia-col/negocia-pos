// PRP-030 · Fase 5: "Meseros: conectar celular" en Mesas. QR grande con la
// dirección de la caja EN ESTE MOMENTO (la IP puede cambiar si el router la
// reparte) y las instrucciones cortas para el mesero.
import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { direccionCorta, rutaQr } from '../lib/meseros';
import { conexionMeseros, guardarMeserosCelular, type ConexionMeseros } from '../services/meseros-repo';
import { AyudaFirewall, TextoEstado } from './meseros-celular';

const MARGEN = 4;

function Qr({ c }: { c: NonNullable<ConexionMeseros['qr']> }) {
  const lado = c.ancho + MARGEN * 2;
  return (
    <svg viewBox={`0 0 ${lado} ${lado}`} className="h-72 w-72 rounded-xl" shapeRendering="crispEdges" role="img" aria-label="Código QR para entrar">
      <rect width={lado} height={lado} fill="#fff" />
      <path d={rutaQr(c, MARGEN)} fill="#000" />
    </svg>
  );
}

function Pasos({ url }: { url: string }) {
  return (
    <ol className="list-decimal space-y-1.5 pl-5 text-sm text-gray-300">
      <li>Conecta el celular al <span className="font-semibold text-white">wifi del local</span>.</li>
      <li>Escanea el código con la cámara (o escribe <span className="font-mono text-white">{direccionCorta(url)}</span>).</li>
      <li>Entra con tu <span className="font-semibold text-white">PIN</span> de vendedor.</li>
      <li>Si el celular dice «sin internet», toca <span className="font-semibold text-white">«Mantener conexión»</span>.</li>
    </ol>
  );
}

function Contenido({ c, esAdmin, onPrender }: { c: ConexionMeseros; esAdmin: boolean; onPrender: () => void }) {
  if (!c.activo) {
    return (
      <div className="space-y-3">
        <TextoEstado estado={c} />
        <p className="text-sm text-gray-400">«Meseros en celular» está apagado (se prende en Negocio).</p>
        {esAdmin && (
          <button onClick={onPrender} className="rounded-xl bg-green-600 px-4 py-2.5 text-sm font-semibold text-ink hover:bg-green-500">
            Prender ahora
          </button>
        )}
      </div>
    );
  }
  if (!c.url || !c.qr) {
    return (
      <p className="text-sm text-amber-300">
        La caja no está conectada a ninguna red. Conéctala al wifi o al cable del router del local y pulsa «Actualizar».
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-5 sm:flex-row">
      <Qr c={c.qr} />
      <div className="flex-1 space-y-3">
        <p className="font-mono text-2xl font-bold text-white">{direccionCorta(c.url)}</p>
        {c.ips.length > 1 && <p className="text-xs text-gray-500">Otras direcciones de la caja: {c.ips.slice(1).join(' · ')}</p>}
        <Pasos url={c.url} />
      </div>
    </div>
  );
}

export function ConectarCelularModal({ esAdmin, onCerrar }: { esAdmin: boolean; onCerrar: () => void }) {
  const [c, setC] = useState<ConexionMeseros | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cargar = useCallback(() => {
    setError(null);
    conexionMeseros().then(setC, (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, []);
  useEffect(cargar, [cargar]);

  async function prender() {
    try {
      await guardarMeserosCelular(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    cargar();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6" onClick={onCerrar}>
      <div className="max-h-[92vh] w-full max-w-2xl overflow-auto rounded-2xl bg-gray-900 p-6" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-lg font-semibold text-white">Meseros: conectar celular</h3>
          <button onClick={cargar} className="flex items-center gap-1 text-xs text-gray-400 hover:text-white">
            <RefreshCw size={12} /> Actualizar
          </button>
        </div>
        {error && <p className="mb-3 text-sm text-red-400">{error}</p>}
        {c && <Contenido c={c} esAdmin={esAdmin} onPrender={prender} />}
        <div className="mt-5 border-t border-gray-800 pt-4">
          <AyudaFirewall />
        </div>
        <button onClick={onCerrar} className="mt-4 w-full rounded-xl bg-gray-800 py-3 text-gray-200 hover:bg-gray-700">
          Cerrar
        </button>
      </div>
    </div>
  );
}
