import type { Producto } from '@/features/inventario/services/products-repo';

/** Lo que se entiende de una frase dictada: "vendí dos aguas a 3 mil". */
export interface OrdenDeVoz {
  consulta: string;
  precio: number | null;
  cantidad: number;
  original: string;
}

// Números que se dejan escritos en palabras ("vendí dos aguas").
const NUMEROS_EN_PALABRAS: Record<string, number> = {
  un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7,
  ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12, trece: 13, catorce: 14,
  quince: 15, veinte: 20, treinta: 30, cuarenta: 40, cincuenta: 50, cien: 100,
};

// Lo que se dice antes del producto: "vendí", "le vendí", "venta de", "se vendieron"…
const PREFIJO_VENTA =
  /^(?:(?:le|les|se)\s+)?(?:vend[ií](?:mos)?|vendieron|vendido|venta|registra(?:r)?(?:\s+una)?\s+venta)(?:\s+de)?\s+/;

// Un número suelto al final menor a esto es parte del nombre ("pilas aa 2"), no un precio.
const PRECIO_MINIMO_SUELTO = 100;

/** Deja la frase con cifras: "$3.500" → "3500", "tres mil" → "3000", "dos" → "2". */
function normalizarCifras(texto: string): string {
  let t = texto
    .toLowerCase()
    .replace(/\$/g, ' ')
    .replace(/(\d)[.,](?=\d{3}\b)/g, '$1')
    .replace(/[¿?¡!.]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  t = t.replace(/\bmedia\s+docena\b/g, '6').replace(/\bdocena\b/g, '12');
  t = t.replace(/\b([a-zñ]+)\b/g, (p) => (p in NUMEROS_EN_PALABRAS ? String(NUMEROS_EN_PALABRAS[p]) : p));
  // "3 mil 500" → 3500 · "3 mil" → 3000 · "a mil" → 1000
  t = t.replace(/\b(\d+)\s+mil(?:\s+(\d{1,3}))?\b/g, (_, miles: string, resto?: string) =>
    String(parseInt(miles) * 1000 + (resto ? parseInt(resto) : 0))
  );
  return t.replace(/\bmil\b/g, '1000');
}

export function interpretarOrden(frase: string): OrdenDeVoz {
  let resto = normalizarCifras(frase).replace(PREFIJO_VENTA, '');

  let precio: number | null = null;
  const conConector = resto.match(/\s+(?:a|por|en|de a)\s+(\d+)\s*(?:pesos?|cop)?(?:\s+(?:c\/u|cada una?))?$/);
  const suelto = resto.match(/\s+(\d+)\s*(?:pesos?|cop)?$/);
  if (conConector) {
    precio = parseInt(conConector[1]);
    resto = resto.slice(0, conConector.index);
  } else if (suelto && parseInt(suelto[1]) >= PRECIO_MINIMO_SUELTO) {
    precio = parseInt(suelto[1]);
    resto = resto.slice(0, suelto.index);
  }

  // Cantidad: solo la cifra ANTES del producto ("2 aguas"), no la del nombre ("agua 600 ml").
  let cantidad = 1;
  const c = resto.match(/^(\d+)\s+(?=[a-zñáéíóú])/);
  if (c) {
    cantidad = Math.max(1, parseInt(c[1]));
    resto = resto.slice(c[0].length);
  }

  return {
    consulta: resto.replace(/^(?:de|del)\s+/, '').trim(),
    precio: precio && precio > 0 ? precio : null,
    cantidad,
    original: frase,
  };
}

/** Sin tildes, minúsculas y en singular ("Jabones" → "jabon"). */
function limpiar(texto: string): string[] {
  return texto
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((w) => (w.length > 4 && w.endsWith('es') ? w.slice(0, -2) : w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w));
}

/**
 * Productos que mejor coinciden con lo dicho, el más probable primero.
 * Cada palabra dicha debe aparecer en el nombre (o ser prefijo de una palabra).
 */
export function buscarCoincidencias(consulta: string, productos: Producto[], max = 5): Producto[] {
  const palabras = limpiar(consulta);
  if (palabras.length === 0) return [];
  return productos
    .map((p) => {
      const nombre = limpiar(p.nombre);
      let puntos = 0;
      for (const w of palabras) {
        if (nombre.includes(w)) puntos += 2;
        else if (nombre.some((n) => n.startsWith(w) || (w.length > 3 && w.startsWith(n)))) puntos += 1;
        else return { p, puntos: 0 };
      }
      // A igualdad de palabras, el nombre más corto es el más específico.
      return { p, puntos: puntos - nombre.length * 0.01 };
    })
    .filter((x) => x.puntos > 0)
    .sort((a, b) => b.puntos - a.puntos)
    .slice(0, max)
    .map((x) => x.p);
}
