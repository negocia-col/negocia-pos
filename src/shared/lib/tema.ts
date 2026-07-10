/**
 * Tema claro/oscuro del POS. El oscuro es el de siempre (por defecto);
 * el claro invierte la escala de grises vía variables CSS (ver index.css).
 * Se persiste en localStorage para que sobreviva reinicios del equipo.
 */
export type Tema = 'oscuro' | 'claro';

const CLAVE = 'pos-tema';

export function temaGuardado(): Tema {
  return localStorage.getItem(CLAVE) === 'claro' ? 'claro' : 'oscuro';
}

export function aplicarTema(tema: Tema) {
  document.documentElement.classList.toggle('light', tema === 'claro');
  localStorage.setItem(CLAVE, tema);
}

export function alternarTema(): Tema {
  const nuevo: Tema = temaGuardado() === 'claro' ? 'oscuro' : 'claro';
  aplicarTema(nuevo);
  return nuevo;
}
