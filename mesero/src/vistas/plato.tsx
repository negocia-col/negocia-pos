// Escoger las opciones de un plato (botones grandes), la cantidad y la nota.
// El precio que se ve es solo una guía: la caja lo recalcula con su carta.
import { useState } from 'preact/hooks';
import { formatoCOP } from '@/shared/lib/format';
import { newId } from '@/shared/lib/id';
import { armarLinea, errorDeSeleccion, etiquetaOpcion, tocarOpcion, type GrupoOpciones, type Seleccion } from '@/features/restaurante/lib/opciones';
import { MAX_CANTIDAD, MAX_NOTA } from '@/features/restaurante/lib/mesas';
import { api, ErrorCaja, textoError } from '../api';
import type { PlatoCarta } from '../lib/carta';
import type { Cuenta } from '../lib/cuenta';

interface Props {
  plato: PlatoCarta;
  mesaId: string;
  onAgregado: (c: Cuenta, texto: string) => void;
  onCerrar: () => void;
}

function Grupo({ g, sel, onTocar }: { g: GrupoOpciones; sel: Seleccion; onTocar: (id: string) => void }) {
  const escogidas = sel[g.id] ?? [];
  return (
    <fieldset class="grupo">
      <legend>
        {g.nombre} <span class="tenue chico">{g.obligatorio ? 'obligatorio' : 'opcional'}{g.maxEscoger > 1 ? ` · hasta ${g.maxEscoger}` : ''}</span>
      </legend>
      {g.opciones.length === 0 && <p class="tenue chico">Hoy no hay opciones de {g.nombre}.</p>}
      <div class="opciones">
        {g.opciones.map((o) => (
          <button key={o.id} class={escogidas.includes(o.id) ? 'opcion activa' : 'opcion'} onClick={() => onTocar(o.id)}>
            {etiquetaOpcion(o)}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

function Cantidad({ n, onCambiar }: { n: number; onCambiar: (n: number) => void }) {
  return (
    <div class="fila cantidad">
      <span>Cantidad</span>
      <button class="toque" disabled={n <= 1} onClick={() => onCambiar(n - 1)}>−</button>
      <span class="cant">{n}</span>
      <button class="toque" disabled={n >= MAX_CANTIDAD} onClick={() => onCambiar(n + 1)}>+</button>
    </div>
  );
}

export function ElegirPlato({ plato, mesaId, onAgregado, onCerrar }: Props) {
  const [sel, setSel] = useState<Seleccion>({});
  const [cantidad, setCantidad] = useState(1);
  const [nota, setNota] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  // Un id por plato: si la señal falla y se reintenta, la caja no lo agrega dos veces.
  const [id] = useState(newId);
  const falta = errorDeSeleccion(plato.grupos, sel);
  const precio = falta ? plato.precio : armarLinea(plato, plato.grupos, sel).precioUnit;

  async function agregar() {
    if (falta || enviando) return;
    setEnviando(true);
    setError(null);
    try {
      const opciones = Object.values(sel).flat();
      const c = await api.agregar(mesaId, { id, productId: plato.id, cantidad, opciones, nota: nota.trim() || null });
      onAgregado(c, `${cantidad} × ${plato.nombre}`);
    } catch (e) {
      const sinSenal = e instanceof ErrorCaja && e.estado === 0;
      setError(sinSenal ? `${textoError(e)} Toca «Agregar» otra vez: si ya había llegado, no se repite.` : textoError(e));
    }
    setEnviando(false);
  }

  return (
    <div class="fondo" onClick={onCerrar}>
      <div class="hoja" onClick={(e) => e.stopPropagation()}>
        <h2>{plato.nombre}</h2>
        {plato.textoDelDia && <p class="tenue">{plato.textoDelDia}</p>}
        {plato.grupos.map((g) => (
          <Grupo key={g.id} g={g} sel={sel} onTocar={(o) => setSel((s) => tocarOpcion(s, g, o))} />
        ))}
        <Cantidad n={cantidad} onCambiar={setCantidad} />
        <textarea value={nota} maxLength={MAX_NOTA} rows={2} placeholder="Nota (ej: sin cebolla)" onInput={(e) => setNota((e.target as HTMLTextAreaElement).value)} />
        {error && <p class="aviso error">{error}</p>}
        {falta && <p class="tenue chico">{falta}</p>}
        <div class="fila">
          <button class="boton" onClick={onCerrar}>Cancelar</button>
          <button class="boton principal" disabled={!!falta || enviando} onClick={agregar}>
            {enviando ? 'Agregando…' : `Agregar ${formatoCOP(precio * cantidad)}`}
          </button>
        </div>
      </div>
    </div>
  );
}
