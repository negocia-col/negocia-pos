// La cuenta de una mesa en el celular: lo pedido, agregar de la carta y el
// botón grande "Enviar a cocina" (bloqueado mientras va: nunca doble envío; si
// la señal falla, Reintentar — la caja no repite lo que ya salió).
import { useRef, useState } from 'preact/hooks';
import { formatoCOP } from '@/shared/lib/format';
import { textoMinutos } from '@/features/restaurante/lib/mesas';
import { api, textoError } from '../api';
import { useCadaRato } from '../hooks';
import { resumenCuenta, type Cuenta, type ItemCuenta } from '../lib/cuenta';
import { Carta } from './carta';
import { EditarNota, Lineas } from './lineas';

const REFRESCO_MS = 5_000;

type Aviso = { tipo: 'exito' | 'error'; texto: string; reintentar?: boolean } | null;

/** La cuenta de la mesa (se relee cada 5 s, menos mientras va un envío) y el envío a cocina. */
function useCuenta(mesaId: string) {
  const [cuenta, setCuenta] = useState<Cuenta | null>(null);
  const [aviso, setAviso] = useState<Aviso>(null);
  const [enviando, setEnviando] = useState(false);
  const enVuelo = useRef(false);
  const cargar = () => api.cuenta(mesaId).then(setCuenta, (e) => setAviso({ tipo: 'error', texto: textoError(e) }));
  useCadaRato(() => {
    if (!enVuelo.current) cargar();
  }, REFRESCO_MS);

  async function enviar() {
    if (enVuelo.current) return; // un segundo toque no hace nada
    enVuelo.current = true;
    setEnviando(true);
    setAviso(null);
    try {
      const { enviados } = await api.enviar(mesaId);
      const texto = enviados > 0 ? `¡Enviado a cocina! ${enviados} plato${enviados === 1 ? '' : 's'}` : 'Ya estaba todo en cocina.';
      setAviso({ tipo: 'exito', texto });
    } catch (e) {
      setAviso({ tipo: 'error', texto: textoError(e), reintentar: true });
    }
    enVuelo.current = false;
    setEnviando(false);
    cargar();
  }
  return { cuenta, setCuenta, aviso, setAviso, enviando, enviar, cargar };
}

interface PieProps {
  total: number;
  sinEnviar: number;
  enviando: boolean;
  ocupado: boolean;
  onAgregar: () => void;
  onEnviar: () => void;
}

function Pie({ total, sinEnviar, enviando, ocupado, onAgregar, onEnviar }: PieProps) {
  return (
    <footer class="pie">
      <div class="total">
        <span class="tenue">Cuenta</span>
        <strong>{formatoCOP(total)}</strong>
      </div>
      <div class="fila">
        <button class="boton grande" disabled={enviando} onClick={onAgregar}>+ Agregar</button>
        <button class="boton grande enviar" disabled={sinEnviar === 0 || enviando || ocupado} onClick={onEnviar}>
          {enviando ? 'Enviando…' : `Enviar a cocina${sinEnviar > 0 ? ` (${sinEnviar})` : ''}`}
        </button>
      </div>
    </footer>
  );
}

export function CuentaMesa({ mesa, onVolver }: { mesa: { id: string; nombre: string }; onVolver: () => void }) {
  const { cuenta, setCuenta, aviso, setAviso, enviando, enviar, cargar } = useCuenta(mesa.id);
  const [ocupado, setOcupado] = useState(false);
  const [verCarta, setVerCarta] = useState(false);
  const [nota, setNota] = useState<ItemCuenta | null>(null);

  async function hacer(accion: () => Promise<unknown>) {
    setOcupado(true);
    setAviso(null);
    await accion().catch((e: unknown) => setAviso({ tipo: 'error', texto: textoError(e) }));
    await cargar();
    setOcupado(false);
  }
  const items = cuenta?.items ?? [];
  const acciones = {
    cantidad: (it: ItemCuenta, n: number) => hacer(() => api.cantidad(it.id, n)),
    nota: (it: ItemCuenta) => setNota(it),
    quitar: (it: ItemCuenta) => hacer(() => api.quitar(it.id)),
  };

  return (
    <main class="con-pie">
      <header class="barra">
        <button class="enlace" onClick={onVolver}>‹ Mesas</button>
        <strong>{mesa.nombre}</strong>
        <span class="tenue chico">{cuenta?.abierta ? textoMinutos(cuenta.minutos) : 'Libre'}</span>
      </header>
      {aviso && (
        <div class={`aviso ${aviso.tipo}`} onClick={() => !aviso.reintentar && setAviso(null)}>
          {aviso.texto}
          {aviso.reintentar && <button class="boton grande" onClick={enviar}>Reintentar envío</button>}
        </div>
      )}
      {cuenta === null ? <p class="centro tenue">Cargando…</p> : <Lineas items={items} acciones={acciones} ocupado={ocupado || enviando} />}
      <Pie {...resumenCuenta(items)} enviando={enviando} ocupado={ocupado} onAgregar={() => setVerCarta(true)} onEnviar={enviar} />
      {verCarta && <Carta mesaId={mesa.id} onAgregado={setCuenta} onCerrar={() => setVerCarta(false)} />}
      {nota && (
        <EditarNota
          titulo={`Nota: ${nota.nombre}`}
          inicial={nota.nota ?? ''}
          onCerrar={() => setNota(null)}
          onGuardar={(n) => {
            setNota(null);
            hacer(() => api.nota(nota.id, n.trim() ? n : null));
          }}
        />
      )}
    </main>
  );
}
