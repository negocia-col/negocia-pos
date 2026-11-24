// El plano de mesas: libre / ocupada, total, minutos y lo que falta enviar.
// Se refresca cada ~5 s mientras está a la vista.
import { useState } from 'preact/hooks';
import { formatoCOP } from '@/shared/lib/format';
import { textoMinutos } from '@/features/restaurante/lib/mesas';
import { api, textoError } from '../api';
import { useCadaRato } from '../hooks';
import type { MesaPlano } from '../lib/cuenta';

const REFRESCO_MS = 5_000;

function TarjetaMesa({ m, onAbrir }: { m: MesaPlano; onAbrir: () => void }) {
  return (
    <button class={m.ocupada ? 'mesa ocupada' : 'mesa'} onClick={onAbrir}>
      <span class="nombre">{m.nombre}</span>
      {m.ocupada ? (
        <span>
          <span class="total">{formatoCOP(m.total)}</span>
          <span class="tenue chico">
            {textoMinutos(m.minutos)}
            {m.mesero ? ` · ${m.mesero}` : ''}
          </span>
          {m.sinEnviar > 0 && <span class="pendiente">{m.sinEnviar} sin enviar</span>}
        </span>
      ) : (
        <span class="tenue">Libre</span>
      )}
    </button>
  );
}

interface Props {
  nombre: string;
  onAbrir: (mesa: { id: string; nombre: string }) => void;
  onSalir: () => void;
}

export function Mesas({ nombre, onAbrir, onSalir }: Props) {
  const [mesas, setMesas] = useState<MesaPlano[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useCadaRato(() => {
    api.mesas().then(
      (m) => {
        setMesas(m);
        setError(null);
      },
      (e) => setError(textoError(e))
    );
  }, REFRESCO_MS);

  return (
    <main>
      <header class="barra">
        <strong>Mesas</strong>
        <span class="tenue chico">{nombre}</span>
        <button class="enlace" onClick={onSalir}>Salir</button>
      </header>
      {error && <p class="aviso error">{error}</p>}
      {mesas === null && !error && <p class="centro tenue">Cargando…</p>}
      {mesas?.length === 0 && <p class="aviso">Aún no hay mesas. El administrador las crea en la caja.</p>}
      <div class="mesas">
        {mesas?.map((m) => <TarjetaMesa key={m.id} m={m} onAbrir={() => onAbrir({ id: m.id, nombre: m.nombre })} />)}
      </div>
    </main>
  );
}
