// PRP-030 · Fase 2: "Carta de hoy". Prender/apagar platos y opciones y el texto
// del día. Solo toca columnas de la caja: no marca nada para subir a la web.
import { and, asc, eq } from 'drizzle-orm';
import { getDb, ejecutarTransaccion } from '@/db';
import { categories, opciones, products } from '@/db/schema';
import { limpiarTextoDelDia, type GrupoOpciones } from '../lib/opciones';
import { gruposPorProducto } from './opciones-repo';

export interface PlatoCarta {
  id: string;
  nombre: string;
  precio: number;
  categoriaNombre: string | null;
  disponibleHoy: boolean;
  textoDelDia: string | null;
  grupos: GrupoOpciones[];
}

/** Los productos que se venden (activos, sin insumos), con sus opciones, por categoría y nombre. */
export async function listarCarta(): Promise<PlatoCarta[]> {
  const db = getDb();
  const [filas, cats, grupos] = await Promise.all([
    db
      .select()
      .from(products)
      .where(and(eq(products.activo, true), eq(products.esInsumo, false)))
      .orderBy(asc(products.nombre)),
    db.select().from(categories),
    gruposPorProducto(),
  ]);
  const nombreCat = new Map(cats.map((c) => [c.id, c.nombre]));
  const platos = filas.map((p) => ({
    id: p.id,
    nombre: p.nombre,
    precio: p.precio,
    categoriaNombre: p.categoriaId ? nombreCat.get(p.categoriaId) ?? null : null,
    disponibleHoy: p.disponibleHoy,
    textoDelDia: p.textoDelDia,
    grupos: grupos.get(p.id) ?? [],
  }));
  // Sin categoría al final; dentro de cada una, por nombre (ya vienen así).
  return platos.sort((a, b) =>
    (a.categoriaNombre ?? '￿').localeCompare(b.categoriaNombre ?? '￿', 'es')
  );
}

/** "Hay hoy" de un plato. Solo productos activos. */
export async function marcarPlatoHoy(id: string, hay: boolean): Promise<void> {
  await getDb()
    .update(products)
    .set({ disponibleHoy: hay })
    .where(and(eq(products.id, id), eq(products.activo, true)));
}

/** Texto del día de un plato ("Sopa de hoy: ajiaco"). Vacío = sin texto. */
export async function guardarTextoDelDia(id: string, texto: string | null): Promise<string | null> {
  const limpio = limpiarTextoDelDia(texto);
  await getDb().update(products).set({ textoDelDia: limpio }).where(eq(products.id, id));
  return limpio;
}

/** "Hoy no hay cerdo": prende/apaga una opción. */
export async function marcarOpcionHoy(id: string, hay: boolean): Promise<void> {
  await getDb().update(opciones).set({ disponibleHoy: hay }).where(eq(opciones.id, id));
}

/** Empezar el día rápido: todos los platos y todas las opciones disponibles. */
export async function todoDisponible(): Promise<void> {
  const db = getDb();
  await ejecutarTransaccion([
    db.update(products).set({ disponibleHoy: true }).where(eq(products.disponibleHoy, false)),
    db.update(opciones).set({ disponibleHoy: true }).where(eq(opciones.disponibleHoy, false)),
  ]);
}
