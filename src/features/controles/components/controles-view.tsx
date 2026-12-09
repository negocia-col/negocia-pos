import { useEffect, useRef, useState } from 'react';
import { Check, X, Package, Search, Plus, Loader2 } from 'lucide-react';
import {
  buscarCompatibilidad, buscarProductosParaControl, cargarControl, registrarResultado,
  type ControlEnEquipo, type ProductoControl, type ResultadoBusqueda,
} from '../services/controles-repo';

/**
 * PRP-034 — "¿Qué control le sirve a este equipo?". Dos pestañas: Buscar (en el
 * mostrador, con "Le sirvió / No le sirvió") y Cargar (quien conoce los controles
 * los pasa de corrido). Misma lógica y textos que la web.
 */
export function ControlesView() {
  const [pestana, setPestana] = useState<'buscar' | 'cargar'>('buscar');
  const [equipoInicial, setEquipoInicial] = useState('');
  return (
    <div className="mx-auto max-w-2xl space-y-4 p-6">
      <div>
        <h2 className="text-xl font-semibold text-white">Controles</h2>
        <p className="text-sm text-gray-400">Qué control le sirve a cada equipo</p>
      </div>
      <div className="flex gap-1 rounded-xl border border-gray-800 bg-gray-900 p-1">
        {([['buscar', 'Buscar'], ['cargar', 'Cargar controles']] as const).map(([k, l]) => (
          <button key={k} onClick={() => setPestana(k)}
            className={`flex-1 rounded-lg px-3 py-2 text-sm font-medium ${pestana === k ? 'bg-green-600 text-white' : 'text-gray-400 hover:text-white'}`}>
            {l}
          </button>
        ))}
      </div>
      {pestana === 'buscar'
        ? <Buscador onAgregarEquipo={(t) => { setEquipoInicial(t); setPestana('cargar'); }} />
        : <Carga equipoInicial={equipoInicial} />}
    </div>
  );
}

const pesos = (n: number) => '$ ' + Math.round(n).toLocaleString('es-CO');
const precios = (c: { precio: number; mayorista: number }) =>
  `Minorista ${pesos(c.precio)}${c.mayorista > 0 ? ` · Mayorista ${pesos(c.mayorista)}` : ''}`;

const campo = 'w-full rounded-xl bg-gray-800 px-3 py-2.5 text-sm text-white outline-none placeholder:text-gray-500 focus:ring-2 focus:ring-green-500';

function Buscador({ onAgregarEquipo }: { onAgregarEquipo: (t: string) => void }) {
  const [texto, setTexto] = useState('');
  const [res, setRes] = useState<ResultadoBusqueda | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ultima = useRef(0);

  useEffect(() => {
    const t = texto.trim();
    if (!t) { setRes(null); setError(null); return; }
    const id = ++ultima.current;
    const espera = setTimeout(async () => {
      try {
        const r = await buscarCompatibilidad(t);
        if (id === ultima.current) { setRes(r); setError(null); }
      } catch (e) {
        if (id === ultima.current) setError(e instanceof Error ? e.message : String(e));
      }
    }, 200);
    return () => clearTimeout(espera);
  }, [texto]);

  const vacio = res && res.equipos.length === 0 && res.controles.length === 0;
  return (
    <div className="space-y-4">
      <div className="relative">
        <Search size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" />
        <input autoFocus value={texto} onChange={(e) => setTexto(e.target.value)}
          placeholder="Equipo o control: samsung lcd, challenger…" className={`${campo} pl-10 text-base`} />
      </div>
      {error && <p className="text-sm text-red-400">{error}</p>}
      {!texto.trim() && <p className="py-10 text-center text-sm text-gray-500">Escribe el equipo del cliente y te muestro qué controles le sirven.</p>}
      {vacio && (
        <div className="space-y-3 py-10 text-center">
          <p className="text-sm text-gray-400">No hay nada guardado para «{texto.trim()}».</p>
          <button onClick={() => onAgregarEquipo(texto.trim())} className="rounded-xl bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-500">
            Agregar este equipo y su control
          </button>
        </div>
      )}
      {res?.equipos.map((sec) => (
        <section key={sec.equipoId} className="space-y-2">
          <h3 className="text-sm font-semibold text-white">{sec.equipo}</h3>
          {sec.controles.length === 0 && <p className="text-xs text-gray-500">Equipo guardado, todavía sin control.</p>}
          {sec.controles.map((c) => <Tarjeta key={c.id + c.equipoId} control={c} />)}
        </section>
      ))}
      {res && res.controles.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-sm font-semibold text-white">Controles que coinciden</h3>
          {res.controles.map((c) => (
            <div key={c.id} className="space-y-1.5 rounded-xl border border-gray-800 bg-gray-900 p-3">
              <p className="text-sm font-medium text-white">{c.nombre}</p>
              <p className="text-xs text-gray-400">Stock: {c.stock} · {precios(c)}</p>
              <div className="flex flex-wrap gap-1.5">
                {c.equipos.map((e) => <span key={e.id} className="rounded-lg border border-gray-700 bg-gray-800 px-2 py-1 text-xs text-gray-200">{e.nombre}</span>)}
              </div>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

function Tarjeta({ control }: { control: ControlEnEquipo }) {
  const [sirvio, setSirvio] = useState(control.sirvio);
  const [fallo, setFallo] = useState(control.fallo);
  const [aviso, setAviso] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  async function marcar(valor: boolean) {
    setOcupado(true); setAviso(null);
    try {
      const r = await registrarResultado(control.id, control.equipoId, valor);
      setSirvio(r.sirvio); setFallo(r.fallo);
      setAviso(valor ? 'Anotado: le sirvió' : 'Anotado: no le sirvió');
    } catch (e) {
      setAviso(e instanceof Error ? e.message : String(e));
    } finally { setOcupado(false); }
  }

  return (
    <div className="flex gap-3 rounded-xl border border-gray-800 bg-gray-900 p-3">
      <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-gray-800 bg-gray-800">
        {control.foto
          ? <img src={control.foto} alt="" className="h-full w-full object-cover" />
          : <Package size={20} className="text-gray-500" />}
      </div>
      <div className="min-w-0 flex-1 space-y-1.5">
        <p className="text-sm font-medium leading-snug text-white">{control.nombre}</p>
        <p className="text-xs text-gray-400">
          {control.stock > 0 ? `Stock: ${control.stock}` : <span className="text-red-400">Sin stock</span>} · sirvió {sirvio} · falló {fallo}
        </p>
        <p className="text-xs text-gray-400">{precios(control)}</p>
        {control.tambienSirveA.length > 0 && (
          <p className="text-xs text-gray-500">También sirve a: {control.tambienSirveA.slice(0, 6).join(', ')}{control.tambienSirveA.length > 6 ? '…' : ''}</p>
        )}
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <button disabled={ocupado} onClick={() => marcar(true)} className="flex items-center gap-1 rounded-lg bg-green-600 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"><Check size={14} /> Le sirvió</button>
          <button disabled={ocupado} onClick={() => marcar(false)} className="flex items-center gap-1 rounded-lg border border-gray-700 px-3 py-1.5 text-xs font-medium text-gray-200 disabled:opacity-50"><X size={14} /> No le sirvió</button>
          {aviso && <span className="text-xs text-gray-400">{aviso}</span>}
        </div>
      </div>
    </div>
  );
}

function Carga({ equipoInicial }: { equipoInicial: string }) {
  const [modo, setModo] = useState<'existente' | 'nuevo'>('existente');
  const [busqueda, setBusqueda] = useState('');
  const [opciones, setOpciones] = useState<ProductoControl[]>([]);
  const [elegido, setElegido] = useState<ProductoControl | null>(null);
  const [nombreNuevo, setNombreNuevo] = useState('');
  const [stock, setStock] = useState('');
  const [costo, setCosto] = useState('');
  const [precio, setPrecio] = useState('');
  const [equipos, setEquipos] = useState(equipoInicial);
  const [mensaje, setMensaje] = useState<{ ok: boolean; texto: string } | null>(null);
  const [guardando, setGuardando] = useState(false);
  const campoBusqueda = useRef<HTMLInputElement>(null);

  useEffect(() => { setEquipos(equipoInicial); }, [equipoInicial]);
  useEffect(() => {
    if (modo !== 'existente' || elegido || !busqueda.trim()) { setOpciones([]); return; }
    const espera = setTimeout(async () => setOpciones(await buscarProductosParaControl(busqueda)), 200);
    return () => clearTimeout(espera);
  }, [busqueda, modo, elegido]);

  function limpiar() {
    setElegido(null); setBusqueda(''); setOpciones([]); setNombreNuevo(''); setStock(''); setCosto(''); setPrecio(''); setEquipos('');
    campoBusqueda.current?.focus();
  }

  async function guardar() {
    setMensaje(null); setGuardando(true);
    try {
      const r = await cargarControl({
        productId: modo === 'existente' ? elegido?.id : undefined,
        nombreNuevo: modo === 'nuevo' ? nombreNuevo : undefined,
        stock: modo === 'nuevo' && stock ? Number(stock) : undefined,
        costo: modo === 'nuevo' && costo ? Number(costo) : undefined,
        precio: modo === 'nuevo' ? Number(precio || 0) : undefined,
        equipos,
      });
      setMensaje({
        ok: true,
        texto: r.enlacesNuevos === r.equipos
          ? `Guardado: ${r.enlacesNuevos} equipo${r.enlacesNuevos === 1 ? '' : 's'} enlazado${r.enlacesNuevos === 1 ? '' : 's'}.`
          : `Guardado. ${r.enlacesNuevos} enlace${r.enlacesNuevos === 1 ? '' : 's'} nuevo${r.enlacesNuevos === 1 ? '' : 's'}; el resto ya estaba.`,
      });
      limpiar();
    } catch (e) {
      setMensaje({ ok: false, texto: e instanceof Error ? e.message : String(e) });
    } finally { setGuardando(false); }
  }

  const listo = (modo === 'existente' ? !!elegido : nombreNuevo.trim().length >= 2 && Number(precio) > 0) && equipos.trim().length > 0;
  return (
    <div className="space-y-4">
      <div className="flex w-fit gap-1 rounded-xl border border-gray-800 bg-gray-900 p-1">
        {([['existente', 'Control que ya tengo'], ['nuevo', 'Control nuevo']] as const).map(([k, l]) => (
          <button key={k} onClick={() => setModo(k)} className={`rounded-lg px-3 py-1.5 text-xs font-medium ${modo === k ? 'bg-green-600 text-white' : 'text-gray-400'}`}>{l}</button>
        ))}
      </div>
      {modo === 'existente' ? (
        <div className="space-y-2">
          <label className="text-xs font-medium text-gray-400">1. ¿Cuál control?</label>
          {elegido ? (
            <div className="flex items-center justify-between rounded-xl border border-green-600 bg-gray-900 px-3 py-2.5">
              <span className="min-w-0 text-sm text-white">
                <span className="flex items-center gap-2"><Package size={16} /> {elegido.nombre}</span>
                <span className="block text-xs text-gray-400">{precios(elegido)} · stock {elegido.stock}</span>
              </span>
              <button onClick={() => { setElegido(null); setBusqueda(''); }} className="text-xs text-green-400">Cambiar</button>
            </div>
          ) : (
            <>
              <input ref={campoBusqueda} value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder="Busca el control por nombre o referencia" className={campo} />
              {opciones.map((o) => (
                <button key={o.id} onClick={() => setElegido(o)} className="w-full rounded-xl border border-gray-800 bg-gray-900 px-3 py-2 text-left text-sm text-white hover:border-green-600">
                  {o.nombre} <span className="text-xs text-gray-500">· stock {o.stock}</span>
                </button>
              ))}
              {busqueda.trim() && opciones.length === 0 && <p className="text-xs text-gray-500">No aparece. Usa «Control nuevo» para crearlo (queda también en el inventario).</p>}
            </>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          <label className="text-xs font-medium text-gray-400">1. Datos del control nuevo</label>
          <input value={nombreNuevo} onChange={(e) => setNombreNuevo(e.target.value)} placeholder="Nombre: Control Challenger RC-12" className={campo} />
          <div className="grid grid-cols-3 gap-2">
            <Numero etiqueta="Cuántos hay" valor={stock} onChange={setStock} />
            <Numero etiqueta="Precio de compra" valor={costo} onChange={setCosto} />
            <Numero etiqueta="Venta minorista (obligatorio)" valor={precio} onChange={setPrecio} />
          </div>
          <p className="text-xs text-gray-500">El control queda en el Inventario; allí se editan precios y stock. El precio mayorista y la foto se ponen en la web.</p>
        </div>
      )}
      <div className="space-y-2">
        <label className="text-xs font-medium text-gray-400">2. ¿A qué equipos les sirve? (separa con coma o un equipo por línea)</label>
        <textarea value={equipos} onChange={(e) => setEquipos(e.target.value)} rows={5} placeholder={'Samsung LCD 32\nSamsung LED 40\nChallenger 32D1'} className={`${campo} resize-y`} />
      </div>
      <button onClick={guardar} disabled={!listo || guardando} className="flex w-full items-center justify-center gap-2 rounded-xl bg-green-600 px-4 py-3 font-medium text-white disabled:opacity-40">
        {guardando ? <Loader2 size={18} className="animate-spin" /> : <Plus size={18} />} Guardar y seguir con otro
      </button>
      {mensaje && <p className={`text-sm ${mensaje.ok ? 'text-green-400' : 'text-red-400'}`}>{mensaje.texto}</p>}
    </div>
  );
}

function Numero({ etiqueta, valor, onChange }: { etiqueta: string; valor: string; onChange: (v: string) => void }) {
  return (
    <label className="block space-y-1">
      <span className="text-xs text-gray-400">{etiqueta}</span>
      <input value={valor} onChange={(e) => onChange(e.target.value.replace(/\D/g, ''))} inputMode="numeric" placeholder="0" className={campo} />
    </label>
  );
}
