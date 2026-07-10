import React from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource-variable/inter';
import App from './App';
import './index.css';
import { aplicarTema, temaGuardado } from './shared/lib/tema';

// Aplicar el tema guardado antes de pintar, para que no haya destello oscuro/claro.
aplicarTema(temaGuardado());

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
