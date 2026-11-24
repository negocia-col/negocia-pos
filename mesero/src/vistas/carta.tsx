// La carta de hoy por categorías, con buscador. Tocar un plato abre sus
// opciones; al agregarlo, la carta sigue abierta para pedir el siguiente.
import { useEffect, useMemo, useState } from 'preact/hooks';
import { formatoCOP } from '@/shared/lib/format';
import { api, textoError } from '../api';
import { filtrarCarta, porCategoria, type PlatoCarta, type Seccion } from '../lib/carta';
import type { Cuenta } from '../lib/cuenta';
import { ElegirPlato } from './plato';

interface Props {
  mesaId: string;
  onAgregado: (c: Cuenta) => void;
  onCerrar: () => void;
}

function Secciones({ secciones, onElegir }: { secciones: Seccion[]; onElegir: (p: PlatoCarta) => void }) {
  return (
    <>
      {secciones.map((s) => (
        <section key={s.categoria}>
          <h3 class="seccion">{s.categoria}</h3>
          {s.platos.map((p) => (
            <button key={p.id} class="plato" disabled={p.agotado} onClick={() => onElegir(p)}>
              <span>
                <strong>{p.nombre}</strong>
                {p.textoDelDia && <span class="tenue chico bloque">{p.textoDelDia}</span>}
              </span>
              <span class="precio">{p.agotado ? 'Agotado' : formatoCOP(p.precio)}</span>
            </button>
          ))}
        </section>
      ))}
    </>
  );
}

export function Carta({ mesaId, onAgregado, onCerrar }: Props) {
  const [platos, setPlatos] = useState<PlatoCarta[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busqueda, setBusqueda] = useState('');
  const [plato, setPlato] = useState<PlatoCarta | null>(null);
  const [listo, setListo] = useState<string | null>(null);

  useEffect(() => {
    api.carta().then(setPlatos, (e) => setError(textoError(e)));
  }, []);
  const secciones = useMemo(() => porCategoria(filtrarCarta(platos ?? [], busqueda)), [platos, busqueda]);

  return (
    <div class="pantalla">
      <header class="barra">
        <button class="enlace" onClick={onCerrar}>‹ Cuenta</button>
        <strong>Carta de hoy</strong>
        <span />
      </header>
      <input
        class="buscar"
        type="search"
        placeholder="Buscar plato…"
        value={busqueda}
        onInput={(e) => setBusqueda((e.target as HTMLInputElement).value)}
      />
      {listo && <p class="aviso exito" onClick={() => setListo(null)}>✓ Agregado: {listo}. Falta «Enviar a cocina».</p>}
      {error && <p class="aviso error">{error}</p>}
      {platos === null && !error && <p class="centro tenue">Cargando carta…</p>}
      {platos?.length === 0 && <p class="aviso">Hoy no hay platos en la carta. Se prenden en la caja, «Carta de hoy».</p>}
      {platos && platos.length > 0 && secciones.length === 0 && <p class="aviso">Ningún plato coincide con «{busqueda}».</p>}
      <Secciones secciones={secciones} onElegir={setPlato} />
      <button class="boton grande listo" onClick={onCerrar}>Listo, ver la cuenta</button>
      {plato && (
        <ElegirPlato
          plato={plato}
          mesaId={mesaId}
          onCerrar={() => setPlato(null)}
          onAgregado={(c, texto) => {
            onAgregado(c);
            setListo(texto);
            setPlato(null);
          }}
        />
      )}
    </div>
  );
}
