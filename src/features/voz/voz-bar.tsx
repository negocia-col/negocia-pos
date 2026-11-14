import { useEffect, useRef, useState } from 'react';
import { Mic, Square, Send } from 'lucide-react';
import type { Producto } from '@/features/inventario/services/products-repo';
import { formatoCOP } from '@/shared/lib/format';
import { interpretarOrden, buscarCoincidencias, type OrdenDeVoz } from './voz-parser';
import { grabar, transcribir, vozDisponible, type Grabacion } from './voz-service';

interface Props {
  productos: Producto[];
  /** Deja el producto en el carrito con la cantidad y el precio dictados. */
  onAgregar: (p: Producto, cantidad: number, precio: number | null) => void;
  onAviso: (mensaje: string) => void;
}

/** Tope de la grabación: pasado este tiempo se termina sola, como si tocaran parar. */
const LIMITE_GRABACION_MS = 30_000;

/**
 * "Dictar venta": el micrófono (con internet) o la casilla de texto (sin internet)
 * producen la misma frase, y de ahí sale una línea en el carrito para confirmar.
 */
export function VozBar({ productos, onAgregar, onAviso }: Props) {
  const [micOk, setMicOk] = useState(false);
  const [grabando, setGrabando] = useState(false);
  const [procesando, setProcesando] = useState(false);
  const [texto, setTexto] = useState('');
  const [duda, setDuda] = useState<{ orden: OrdenDeVoz; opciones: Producto[] } | null>(null);
  const grabacion = useRef<Grabacion | null>(null);
  const temporizador = useRef<number | null>(null);
  // El temporizador debe llamar a la versión más reciente de alternarGrabacion
  // (la que ve grabando=true), no a la del render en que se armó.
  const alternarRef = useRef<() => void>(() => {});

  function detenerTemporizador() {
    if (temporizador.current !== null) {
      window.clearTimeout(temporizador.current);
      temporizador.current = null;
    }
  }

  useEffect(() => {
    let vivo = true;
    const revisar = () => vozDisponible().then((ok) => vivo && setMicOk(ok));
    revisar();
    window.addEventListener('online', revisar);
    window.addEventListener('offline', revisar);
    return () => {
      vivo = false;
      window.removeEventListener('online', revisar);
      window.removeEventListener('offline', revisar);
      detenerTemporizador();
      grabacion.current?.cancelar();
    };
  }, []);

  function procesar(frase: string) {
    setDuda(null);
    const orden = interpretarOrden(frase);
    if (!orden.consulta) {
      onAviso('No entendí qué producto era. Intenta de nuevo.');
      return;
    }
    const coincidencias = buscarCoincidencias(orden.consulta, productos);
    if (coincidencias.length === 0) {
      onAviso(`No encontré "${orden.consulta}" en el inventario.`);
    } else if (coincidencias.length === 1) {
      onAgregar(coincidencias[0], orden.cantidad, orden.precio);
    } else {
      setDuda({ orden, opciones: coincidencias });
    }
  }

  async function alternarGrabacion() {
    if (grabando) {
      detenerTemporizador();
      setGrabando(false);
      setProcesando(true);
      try {
        const audio = await grabacion.current!.detener();
        const frase = await transcribir(audio);
        if (!frase) onAviso('No se escuchó nada. Intenta de nuevo.');
        else {
          setTexto(frase);
          procesar(frase);
        }
      } catch (e) {
        onAviso(e instanceof Error ? e.message : String(e));
      } finally {
        grabacion.current = null;
        setProcesando(false);
      }
      return;
    }
    try {
      grabacion.current = await grabar();
      setGrabando(true);
      detenerTemporizador();
      temporizador.current = window.setTimeout(() => {
        temporizador.current = null;
        if (grabacion.current) void alternarRef.current();
      }, LIMITE_GRABACION_MS);
    } catch (e) {
      onAviso(e instanceof Error ? e.message : String(e));
    }
  }
  alternarRef.current = () => void alternarGrabacion();

  function enviarTexto() {
    if (texto.trim()) procesar(texto);
  }

  return (
    <div className="mb-3 rounded-xl border border-gray-800 bg-gray-900 p-3">
      <div className="flex items-center gap-2">
        {micOk && (
          <button
            onClick={alternarGrabacion}
            disabled={procesando}
            title={grabando ? 'Terminar y entender' : 'Dictar una venta'}
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-ink disabled:opacity-40 ${
              grabando ? 'animate-pulse bg-red-500' : 'bg-green-600 hover:bg-green-500'
            }`}
          >
            {grabando ? <Square size={16} /> : <Mic size={18} />}
          </button>
        )}
        <input
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && enviarTexto()}
          placeholder={
            procesando
              ? 'Entendiendo…'
              : grabando
                ? 'Escuchando… toca el cuadro para terminar'
                : micOk
                  ? 'Toca el micrófono o escribe: "vendí 2 aguas a 3 mil"'
                  : 'Sin internet: escribe "vendí 2 aguas a 3 mil"'
          }
          className="flex-1 rounded-xl bg-gray-800 px-3 py-2.5 text-sm text-white outline-none focus:ring-2 focus:ring-green-500"
        />
        <button
          onClick={enviarTexto}
          disabled={!texto.trim()}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gray-800 text-gray-300 hover:text-white disabled:opacity-40"
          title="Agregar a la venta"
        >
          <Send size={16} />
        </button>
      </div>

      {duda && (
        <div className="mt-3">
          <p className="mb-2 text-xs text-gray-400">
            ¿Cuál era? {duda.orden.cantidad > 1 ? `(${duda.orden.cantidad} unidades` : '('}
            {duda.orden.precio ? `${duda.orden.cantidad > 1 ? ' a ' : 'a '}${formatoCOP(duda.orden.precio)}` : ''})
          </p>
          <div className="flex flex-wrap gap-2">
            {duda.opciones.map((p) => (
              <button
                key={p.id}
                onClick={() => {
                  onAgregar(p, duda.orden.cantidad, duda.orden.precio);
                  setDuda(null);
                  setTexto('');
                }}
                className="rounded-xl bg-gray-800 px-3 py-1.5 text-left text-xs text-white hover:bg-green-700"
              >
                {p.nombre} · {formatoCOP(p.precio)}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
