import { fetch } from '@tauri-apps/plugin-http';
import { eq, isNotNull, sql } from 'drizzle-orm';
import { getDb } from '@/db';
import { productoFoto } from '@/db/schema';
import { fotoPermitida } from '@/features/controles/lib/sync-controles-lib';
import { reducirFoto } from '@/features/controles/lib/reducir-foto';

/** Fotos por descargar en cada vuelta (el resto sigue en la siguiente): no cargar un computador lento. */
const FOTOS_POR_VUELTA = 40;
/** Descargas al mismo tiempo. */
const EN_PARALELO = 4;
let bajando = false;

/** Foto reducida (data URL) de cada producto que ya se descargó. Es lo que pinta el carrito. */
export async function listarFotosProductos(): Promise<Map<string, string>> {
  const filas = await getDb()
    .select({ id: productoFoto.productId, data: productoFoto.imagenData })
    .from(productoFoto)
    .where(isNotNull(productoFoto.imagenData));
  const mapa = new Map<string, string>();
  for (const f of filas) if (f.data) mapa.set(f.id, f.data);
  return mapa;
}

/**
 * Baja las fotos de producto que faltan (o cuya foto cambió en la web) y las guarda REDUCIDAS
 * para verlas sin internet. Nunca lanza: sin internet o con una foto dañada se reintenta en la
 * próxima vuelta. Devuelve cuántas bajó. Solo se descargan fotos del bucket de la web (`fotoPermitida`).
 */
export async function bajarFotosProductos(): Promise<number> {
  if (bajando) return 0;
  bajando = true;
  let bajadas = 0;
  try {
    const db = getDb();
    const filas = await db
      .select({ id: productoFoto.productId, url: productoFoto.imagenUrl })
      .from(productoFoto)
      .where(sql`${productoFoto.imagenUrl} IS NOT NULL AND ${productoFoto.imagenUrl} IS NOT ${productoFoto.imagenDe}`)
      .limit(FOTOS_POR_VUELTA);
    const cola = filas.filter((f) => f.url && fotoPermitida(f.url));
    const trabajador = async () => {
      for (let f = cola.shift(); f; f = cola.shift()) {
        try {
          const resp = await fetch(f.url as string);
          if (!resp.ok) continue;
          const data = await reducirFoto(await resp.arrayBuffer(), resp.headers.get('content-type') ?? undefined);
          await db.update(productoFoto).set({ imagenData: data, imagenDe: f.url }).where(eq(productoFoto.productId, f.id));
          bajadas++;
        } catch {
          // esta foto falló (dañada o sin internet): las demás siguen
        }
      }
    };
    await Promise.all(Array.from({ length: EN_PARALELO }, trabajador));
  } catch {
    // sin base o sin internet: se reintenta en la próxima vuelta
  } finally {
    bajando = false;
  }
  return bajadas;
}
