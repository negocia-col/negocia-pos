// PRP-030 · Fase 4: "Impresora de cocina" en Ajustes del negocio (modo restaurante).
// Solo impresora de RED: IP, puerto, ancho del papel, activa y "Probar impresora".
import { useEffect, useState } from 'react';
import { Printer } from 'lucide-react';
import { ANCHOS_MM, columnas, type AnchoMm, type ConfigImpresora } from '../lib/impresora';
import { IMPRESORA_NUEVA, guardarImpresora, obtenerImpresora, probarImpresora } from '../services/impresora-repo';

type Aviso = { texto: string; error: boolean } | null;
const CAMPO = 'w-full rounded-xl bg-gray-800 px-3 py-2 text-sm text-gray-200 outline-none focus:ring-1 focus:ring-green-500';

export function ImpresoraCocina() {
  const [cfg, setCfg] = useState<ConfigImpresora | null>(null);
  const [puerto, setPuerto] = useState('');
  const [aviso, setAviso] = useState<Aviso>(null);
  const [probando, setProbando] = useState(false);

  useEffect(() => {
    obtenerImpresora().then((c) => {
      const v = c ?? IMPRESORA_NUEVA;
      setCfg(v);
      setPuerto(String(v.puerto));
    });
  }, []);
  if (!cfg) return null;

  const set = (cambios: Partial<ConfigImpresora>) => setCfg({ ...cfg, ...cambios });
  const actual = (): ConfigImpresora => ({ ...cfg, puerto: Number(puerto) });

  async function correr(accion: () => Promise<void>, exito: string) {
    setAviso(null);
    try {
      await accion();
      setAviso({ texto: exito, error: false });
    } catch (e) {
      setAviso({ texto: e instanceof Error ? e.message : String(e), error: true });
    }
  }

  async function probar() {
    setProbando(true);
    const c = actual();
    await correr(() => probarImpresora(c.ip, c.puerto, c.anchoMm), 'Listo: revisa que la hoja salga con tildes y ñ bien.');
    setProbando(false);
  }

  return (
    <section className="rounded-2xl bg-gray-900 p-5">
      <h3 className="mb-1 flex items-center gap-2 text-sm font-semibold text-gray-200">
        <Printer size={15} /> Impresora de cocina
      </h3>
      <p className="mb-3 text-xs text-gray-500">
        Impresora térmica conectada al router con cable de red. La IP sale en su hoja de configuración
        (déjala fija en el router para que no cambie).
      </p>
      <div className="grid gap-3 sm:grid-cols-[1fr,110px,140px]">
        <label className="block">
          <span className="mb-1 block text-xs text-gray-500">IP de la impresora</span>
          <input value={cfg.ip} onChange={(e) => set({ ip: e.target.value })} placeholder="192.168.1.50" inputMode="decimal" className={CAMPO} />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs text-gray-500">Puerto</span>
          <input value={puerto} onChange={(e) => setPuerto(e.target.value.replace(/\D/g, ''))} inputMode="numeric" className={CAMPO} />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs text-gray-500">Papel</span>
          <select value={cfg.anchoMm} onChange={(e) => set({ anchoMm: Number(e.target.value) as AnchoMm })} className={CAMPO}>
            {ANCHOS_MM.map((a) => (
              <option key={a} value={a}>{a} mm ({columnas(a)} letras)</option>
            ))}
          </select>
        </label>
      </div>
      <label className="mt-3 flex items-center gap-2 text-sm text-gray-300">
        <input type="checkbox" checked={cfg.activa} onChange={(e) => set({ activa: e.target.checked })} />
        Imprimir las comandas en esta impresora
      </label>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button onClick={probar} disabled={probando} className="rounded-xl bg-gray-800 px-4 py-2 text-sm text-gray-200 hover:bg-gray-700 disabled:opacity-40">
          {probando ? 'Probando…' : 'Probar impresora'}
        </button>
        <button
          onClick={() => correr(() => guardarImpresora(actual()), 'Impresora guardada.')}
          className="rounded-xl bg-green-600 px-4 py-2 text-sm font-semibold text-ink hover:bg-green-500"
        >
          Guardar impresora
        </button>
        {aviso && <span className={`text-sm ${aviso.error ? 'text-red-400' : 'text-green-400'}`}>{aviso.texto}</span>}
      </div>
    </section>
  );
}
