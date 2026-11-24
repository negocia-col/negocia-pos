// PRP-030 · Fase 2: grupos de opciones de los platos. Viven solo en la caja.
import { asc, eq, inArray } from 'drizzle-orm';
import { getDb, ejecutarTransaccion, type QueryConstruible } from '@/db';
import { gruposOpciones, opciones } from '@/db/schema';
import { validarGrupos, type GrupoOpciones } from '../lib/opciones';

/** Grupos (con sus opciones, en orden) de todos los platos, por id de producto. */
export async function gruposPorProducto(productIds?: string[]): Promise<Map<string, GrupoOpciones[]>> {
  const db = getDb();
  const filtro = productIds ? inArray(gruposOpciones.productId, productIds) : undefined;
  if (productIds && productIds.length === 0) return new Map();
  const grupos = await db
    .select()
    .from(gruposOpciones)
    .where(filtro)
    .orderBy(asc(gruposOpciones.orden), asc(gruposOpciones.nombre));
  if (grupos.length === 0) return new Map();
  const ops = await db
    .select()
    .from(opciones)
    .where(inArray(opciones.grupoId, grupos.map((g) => g.id)))
    .orderBy(asc(opciones.orden), asc(opciones.nombre));

  const porProducto = new Map<string, GrupoOpciones[]>();
  for (const g of grupos) {
    const lista = porProducto.get(g.productId) ?? [];
    lista.push({
      id: g.id,
      nombre: g.nombre,
      obligatorio: g.obligatorio,
      maxEscoger: g.maxEscoger,
      opciones: ops
        .filter((o) => o.grupoId === g.id)
        .map((o) => ({ id: o.id, nombre: o.nombre, precioExtra: o.precioExtra, disponibleHoy: o.disponibleHoy })),
    });
    porProducto.set(g.productId, lista);
  }
  return porProducto;
}

/** Los grupos de un plato. */
export async function gruposDe(productId: string): Promise<GrupoOpciones[]> {
  return (await gruposPorProducto([productId])).get(productId) ?? [];
}

/**
 * Reemplaza los grupos de un plato por los que dejó el dueño en el formulario,
 * en UNA transacción (o todo o nada). Las ventas no apuntan a las opciones (el
 * detalle se guarda como texto), así que borrar y volver a crear es seguro; se
 * conservan los ids y lo apagado hoy de cada opción.
 */
export async function guardarOpciones(productId: string, grupos: GrupoOpciones[]): Promise<void> {
  const limpios = validarGrupos(grupos);
  const db = getDb();
  const viejos = await db
    .select({ id: gruposOpciones.id })
    .from(gruposOpciones)
    .where(eq(gruposOpciones.productId, productId));
  const qs: QueryConstruible[] = [];
  if (viejos.length > 0) {
    qs.push(db.delete(opciones).where(inArray(opciones.grupoId, viejos.map((g) => g.id))));
    qs.push(db.delete(gruposOpciones).where(eq(gruposOpciones.productId, productId)));
  }
  limpios.forEach((g, i) => {
    qs.push(
      db.insert(gruposOpciones).values({
        id: g.id, productId, nombre: g.nombre, obligatorio: g.obligatorio, maxEscoger: g.maxEscoger, orden: i,
      })
    );
    g.opciones.forEach((o, j) => {
      qs.push(
        db.insert(opciones).values({
          id: o.id, grupoId: g.id, nombre: o.nombre, precioExtra: o.precioExtra, disponibleHoy: o.disponibleHoy, orden: j,
        })
      );
    });
  });
  if (qs.length > 0) await ejecutarTransaccion(qs);
}
