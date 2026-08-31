/**
 * Tema claro/oscuro del POS. El oscuro es el de siempre (por defecto);
 * el claro invierte la escala de grises vía variables CSS (ver index.css).
 * Se persiste en localStorage para que sobreviva reinicios del equipo.
 *
 * La clase que se marca en el <html> es `dark`, la misma que usa negocia-web:
 * con marcas distintas en cada app, un componente copiado de una a otra salía
 * con los colores al revés.
 */
export type Tema = 'oscuro' | 'claro';

const CLAVE = 'pos-tema';

export function temaGuardado(): Tema {
  return localStorage.getItem(CLAVE) === 'claro' ? 'claro' : 'oscuro';
}

export function aplicarTema(tema: Tema) {
  document.documentElement.classList.toggle('dark', tema === 'oscuro');
  localStorage.setItem(CLAVE, tema);
}

export function alternarTema(): Tema {
  const nuevo: Tema = temaGuardado() === 'claro' ? 'oscuro' : 'claro';
  aplicarTema(nuevo);
  return nuevo;
}
