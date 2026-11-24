// PRP-030 · Fase 5: interruptor "Meseros en celular" en Negocio (modo
// restaurante). Apagado por defecto. Prendido, la caja abre su servidor en la
// red del local (puerto 8787) para que los meseros tomen pedidos desde el celular.
import { useEffect, useState } from 'react';
import { Smartphone } from 'lucide-react';
import { PUERTO_MESEROS } from '../lib/meseros';
import { guardarMeserosCelular, obtenerMeserosCelular, sincronizarMeseros, type EstadoMeseros } from '../services/meseros-repo';

/** La primera vez Windows pregunta por el Firewall: sin "Redes privadas" los celulares no entran. */
export function AyudaFirewall() {
  return (
    <p className="text-xs text-gray-500">
      <span className="font-semibold text-gray-400">En Windows:</span> la primera vez sale un aviso del Firewall.
      Marca <span className="font-semibold text-gray-300">«Redes privadas»</span> y pulsa{' '}
      <span className="font-semibold text-gray-300">«Permitir acceso»</span>. Si ya se canceló, o el wifi del local está
      como red «Pública», los celulares no conectan: en Windows pon el wifi del local como red privada y permite NegocIA
      POS en el Firewall (puerto {PUERTO_MESEROS}).
    </p>
  );
}

/** Estado del servidor en palabras. */
export function TextoEstado({ estado }: { estado: EstadoMeseros | null }) {
  if (!estado) return null;
  if (estado.error) return <p className="text-sm text-red-400">{estado.error}</p>;
  if (!estado.pagina) return <p className="text-sm text-amber-300">Esta versión de la caja no trae la página del mesero.</p>;
  return estado.activo ? (
    <p className="text-sm text-green-400">Encendido: los meseros ya pueden conectarse (ve a Mesas → «Meseros: conectar celular»).</p>
  ) : (
    <p className="text-sm text-gray-500">Apagado.</p>
  );
}

export function MeserosCelular() {
  const [prendido, setPrendido] = useState<boolean | null>(null);
  const [estado, setEstado] = useState<EstadoMeseros | null>(null);
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    obtenerMeserosCelular().then(setPrendido);
    sincronizarMeseros().then(setEstado, (e: unknown) => setEstado({ activo: false, error: String(e), pagina: true }));
  }, []);
  if (prendido === null) return null;

  async function cambiar(v: boolean) {
    setOcupado(true);
    try {
      setEstado(await guardarMeserosCelular(v));
      setPrendido(v);
    } catch (e) {
      setEstado({ activo: false, error: e instanceof Error ? e.message : String(e), pagina: true });
    }
    setOcupado(false);
  }

  return (
    <section className="rounded-2xl bg-gray-900 p-5">
      <h3 className="mb-1 flex items-center gap-2 text-sm font-semibold text-gray-200">
        <Smartphone size={15} /> Meseros en celular
      </h3>
      <p className="mb-3 text-xs text-gray-500">
        Los meseros toman el pedido desde su celular conectado al wifi del local (no necesitan internet ni instalar
        nada). Entran con su PIN de vendedor. No pueden cobrar ni ver ventas.
      </p>
      <label className="mb-2 flex items-center gap-2 text-sm text-gray-300">
        <input type="checkbox" checked={prendido} disabled={ocupado} onChange={(e) => cambiar(e.target.checked)} />
        Dejar entrar a los meseros desde el celular
      </label>
      <TextoEstado estado={estado} />
      <div className="mt-3">
        <AyudaFirewall />
      </div>
    </section>
  );
}
