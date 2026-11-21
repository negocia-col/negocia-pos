import { Cloud } from 'lucide-react';
import { useRef } from 'react';
import { RENGLONES_ARRIBA, RENGLONES_ABAJO, type Negocio } from '../services/business-repo';
import type { FormatoRecibo } from '../lib/formato-recibo';
import { Divisor, EncabezadoRecibo, PieRecibo } from './recibo-impreso';

/**
 * Secciones del recibo en la pestaña Negocio.
 * - Sin vincular: se edita aquí como siempre (logo + renglones).
 * - Vinculada (PRP-029 f6): solo lectura, "Se edita en la web".
 */

/** Tamaño máximo del logo (base64 vive en la base de datos). */
const LOGO_MAX_BYTES = 300 * 1024;
const CAMPO =
  'w-full rounded-xl bg-gray-800 px-3 py-2 text-sm text-gray-200 outline-none focus:ring-1 focus:ring-green-500';

interface EditableProps {
  negocio: Negocio;
  set: (cambios: Partial<Negocio>) => void;
  onError: (texto: string) => void;
}

export function ReciboEditable({ negocio, set, onError }: EditableProps) {
  const fileRef = useRef<HTMLInputElement>(null);

  const setRenglon = (lado: 'arriba' | 'abajo', i: number, valor: string) => {
    const recibo = { ...negocio.recibo, [lado]: [...negocio.recibo[lado]] };
    recibo[lado][i] = valor;
    set({ recibo });
  };

  const subirLogo = (archivo: File | undefined) => {
    if (!archivo) return;
    if (archivo.size > LOGO_MAX_BYTES) {
      onError('El logo es muy pesado. Usa una imagen de menos de 300 KB.');
      return;
    }
    const lector = new FileReader();
    lector.onload = () => set({ logo: String(lector.result) });
    lector.readAsDataURL(archivo);
  };

  return (
    <>
      <section className="rounded-2xl bg-gray-900 p-5">
        <h3 className="mb-1 text-sm font-semibold text-gray-200">Logo del recibo</h3>
        <p className="mb-3 text-xs text-gray-500">
          Sale centrado arriba del recibo. Ideal: imagen sencilla en blanco y negro, menos de 300 KB.
        </p>
        <div className="flex items-center gap-4">
          {negocio.logo ? (
            <img src={negocio.logo} alt="Logo" className="h-16 max-w-[160px] rounded bg-[#fff] object-contain p-1" />
          ) : (
            <div className="flex h-16 w-28 items-center justify-center rounded border border-dashed border-gray-700 text-xs text-gray-500">
              Sin logo
            </div>
          )}
          <div className="flex gap-2">
            <button
              onClick={() => fileRef.current?.click()}
              className="rounded-xl bg-gray-800 px-3 py-2 text-sm text-gray-200 hover:bg-gray-700"
            >
              {negocio.logo ? 'Cambiar…' : 'Subir logo…'}
            </button>
            {negocio.logo && (
              <button
                onClick={() => set({ logo: null })}
                className="rounded-xl bg-gray-800 px-3 py-2 text-sm text-red-400 hover:bg-gray-700"
              >
                Quitar
              </button>
            )}
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(e) => subirLogo(e.target.files?.[0])}
          />
        </div>
      </section>

      <section className="rounded-2xl bg-gray-900 p-5">
        <h3 className="mb-1 text-sm font-semibold text-gray-200">Texto del recibo</h3>
        <p className="mb-3 text-xs text-gray-500">
          {RENGLONES_ARRIBA} renglones arriba (encabezado) y {RENGLONES_ABAJO} abajo (despedida). Los que dejes
          vacíos no se imprimen.
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            {negocio.recibo.arriba.map((v, i) => (
              <input
                key={`a${i}`}
                value={v}
                onChange={(e) => setRenglon('arriba', i, e.target.value)}
                placeholder={i === 0 ? negocio.nombre || 'Nombre del negocio' : `Renglón ${i + 1} (arriba)`}
                className={CAMPO}
              />
            ))}
          </div>
          <div className="space-y-2">
            {negocio.recibo.abajo.map((v, i) => (
              <input
                key={`b${i}`}
                value={v}
                onChange={(e) => setRenglon('abajo', i, e.target.value)}
                placeholder={i === 0 ? '¡Gracias por su compra!' : `Renglón ${i + 1} (abajo)`}
                className={CAMPO}
              />
            ))}
          </div>
        </div>
      </section>
    </>
  );
}

/** Caja vinculada: el formato lo manda la web. */
export function ReciboSoloLectura({ desdeWeb }: { desdeWeb: boolean }) {
  return (
    <section className="rounded-2xl bg-gray-900 p-5">
      <h3 className="mb-1 flex items-center gap-1.5 text-sm font-semibold text-gray-200">
        <Cloud size={15} /> Formato del recibo
      </h3>
      <p className="text-sm text-gray-300">Se edita en la web: Ajustes → Recibo</p>
      <p className="mt-1 text-xs text-gray-500">
        {desdeWeb
          ? 'La caja imprime el mismo recibo que la web (logo, encabezado y pie). Los cambios llegan solos al sincronizar.'
          : 'Todavía no ha bajado el formato de la web: mientras tanto la caja imprime con el que tenía. Llega en la próxima sincronización.'}
      </p>
    </section>
  );
}

/** Vista previa con el mismo dibujo que el recibo impreso. */
export function VistaPreviaRecibo({ formato, numero }: { formato: FormatoRecibo; numero: string }) {
  const fila = { display: 'flex', justifyContent: 'space-between', margin: '2px 0' } as const;
  return (
    <div>
      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">Vista previa</p>
      <div className="rounded-xl bg-[#fff] px-4 py-4 font-mono text-[11px] text-black">
        <EncabezadoRecibo formato={formato} />
        <div style={{ textAlign: 'center', fontSize: '10px', marginBottom: '4px' }}>Recibo de venta {numero}</div>
        <Divisor />
        <div>09/07/2026, 9:45 p. m.</div>
        <div>Atendió: María</div>
        <Divisor />
        <div style={{ fontWeight: 'bold', margin: '2px 0' }}>Pan aliñado</div>
        <div style={fila}>
          <span>2 × $ 2.500</span>
          <span>$ 5.000</span>
        </div>
        <Divisor />
        <div style={fila}>
          <span>Pago:</span>
          <span>Efectivo</span>
        </div>
        <Divisor />
        <div style={{ ...fila, fontWeight: 'bold', fontSize: '14px', margin: '4px 0' }}>
          <span>TOTAL</span>
          <span>$ 5.000</span>
        </div>
        <Divisor />
        <PieRecibo formato={formato} />
      </div>
    </div>
  );
}
