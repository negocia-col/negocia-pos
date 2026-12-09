/**
 * Reduce una foto (bytes) a un JPEG pequeño en forma de data URL, para guardarla en la base
 * local y verla sin internet. Necesita el navegador de la app (canvas); no corre en Node.
 * 400 px de lado mayor y calidad 0.7 ≈ 20–30 KB por foto.
 */
const LADO_MAXIMO = 400;

export async function reducirFoto(bytes: ArrayBuffer, tipo = 'image/jpeg'): Promise<string> {
  const imagen = await createImageBitmap(new Blob([bytes], { type: tipo }));
  try {
    const escala = Math.min(1, LADO_MAXIMO / Math.max(imagen.width, imagen.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(imagen.width * escala));
    canvas.height = Math.max(1, Math.round(imagen.height * escala));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('No se pudo preparar la foto');
    ctx.drawImage(imagen, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.7);
  } finally {
    imagen.close();
  }
}
