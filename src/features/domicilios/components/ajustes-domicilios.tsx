// PRP-033 · Fase 1: ajustes de domicilios en Negocio (solo restaurante): valor
// del domicilio por defecto y qué vendedores son domiciliarios fijos o externos.
import { useEffect, useState } from 'react';
import { Bike } from 'lucide-react';
import {
  guardarValorDomicilio, listarVendedoresConMarca, marcarDomiciliario, obtenerValorDomicilio, type Domiciliario,
} from '../services/ajustes-domicilios-repo';
import type { TipoDomiciliario } from '../lib/domicilios';

const CAMPO = 'rounded-xl bg-gray-800 px-3 py-2 text-sm text-gray-200 outline-none focus:ring-1 focus:ring-green-500';

export function AjustesDomicilios() {
  const [valor, setValor] = useState('');
  const [vendedores, setVendedores] = useState<Domiciliario[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const recargar = () => listarVendedoresConMarca().then(setVendedores, () => {});
  useEffect(() => {
    obtenerValorDomicilio().then((v) => setValor(String(v)), () => {});
    recargar();
  }, []);

  async function hacer(accion: () => Promise<void>, ok: string) {
    try {
      await accion();
      setMsg(ok);
      recargar();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <section className="rounded-2xl border border-gray-800 bg-gray-900 p-5">
      <h3 className="mb-1 flex items-center gap-1.5 font-semibold text-white"><Bike size={16} /> Domicilios</h3>
      <p className="mb-3 text-xs text-gray-500">
        Fijo (empleado): el valor del domicilio es del negocio y suma en ventas. Externo (por carrera): el valor es suyo y se le paga en el cuadre.
      </p>
      <div className="mb-4 flex items-center gap-2">
        <span className="text-sm text-gray-400">Valor del domicilio por defecto</span>
        <input inputMode="numeric" value={valor} onChange={(e) => setValor(e.target.value.replace(/[^\d]/g, ''))} className={`${CAMPO} w-28 text-right`} />
        <button onClick={() => hacer(() => guardarValorDomicilio(Number(valor || '0')), 'Valor guardado.')}
          className="rounded-xl bg-green-600 px-3 py-2 text-sm font-medium text-ink hover:bg-green-500">Guardar</button>
      </div>
      <div className="flex flex-col gap-1.5">
        {vendedores.map((v) => (
          <div key={v.id} className="flex items-center justify-between rounded-xl bg-gray-800/60 px-3 py-2">
            <span className="text-sm text-white">{v.nombre}</span>
            <select value={v.tipo ?? ''} className={CAMPO}
              onChange={(e) => hacer(() => marcarDomiciliario(v.id, (e.target.value || null) as TipoDomiciliario | null), 'Domiciliario actualizado.')}>
              <option value="">No es domiciliario</option>
              <option value="fijo">Domiciliario fijo</option>
              <option value="externo">Domiciliario externo</option>
            </select>
          </div>
        ))}
      </div>
      {msg && <p className="mt-2 text-xs text-green-400">{msg}</p>}
    </section>
  );
}
