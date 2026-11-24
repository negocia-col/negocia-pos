// PRP-030 · Fase 5: la página del mesero (la sirve la caja por el wifi del local).
// Entrar con PIN → plano de mesas → cuenta de la mesa → carta → enviar a cocina.
import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { api, cuandoSePierdaLaSesion, textoError } from './api';
import { Entrar } from './vistas/entrar';
import { Mesas } from './vistas/mesas';
import { CuentaMesa } from './vistas/cuenta';
import './estilos.css';

type Pantalla =
  | { v: 'cargando' }
  | { v: 'sin-caja'; error: string }
  | { v: 'entrar' }
  | { v: 'mesas' }
  | { v: 'cuenta'; mesa: { id: string; nombre: string } };

function App() {
  const [pantalla, setPantalla] = useState<Pantalla>({ v: 'cargando' });
  const [nombre, setNombre] = useState('');

  function revisar() {
    setPantalla({ v: 'cargando' });
    api.sesion().then(
      (s) => {
        setNombre(s.nombre);
        setPantalla({ v: 'mesas' });
      },
      (e: { estado?: number }) => setPantalla(e.estado === 401 ? { v: 'entrar' } : { v: 'sin-caja', error: textoError(e) })
    );
  }
  useEffect(() => {
    cuandoSePierdaLaSesion(() => setPantalla({ v: 'entrar' }));
    revisar();
  }, []);

  function salir() {
    api.salir().catch(() => {});
    setPantalla({ v: 'entrar' });
  }

  switch (pantalla.v) {
    case 'cargando':
      return <p class="centro tenue">Conectando con la caja…</p>;
    case 'sin-caja':
      return (
        <div class="centro">
          <p class="aviso error">{pantalla.error}</p>
          <button class="boton grande" onClick={revisar}>Reintentar</button>
        </div>
      );
    case 'entrar':
      return <Entrar onListo={(n) => { setNombre(n); setPantalla({ v: 'mesas' }); }} />;
    case 'mesas':
      return <Mesas nombre={nombre} onAbrir={(mesa) => setPantalla({ v: 'cuenta', mesa })} onSalir={salir} />;
    case 'cuenta':
      return <CuentaMesa mesa={pantalla.mesa} onVolver={() => setPantalla({ v: 'mesas' })} />;
  }
}

render(<App />, document.getElementById('app') as HTMLElement);
