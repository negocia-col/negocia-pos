import nacl from 'tweetnacl';

/**
 * Verificación OFFLINE de códigos de licencia.
 * El código lo genera Yojhan con su clave privada (scripts/licencias/) y la app
 * solo necesita la clave PÚBLICA para confirmar que es auténtico — sin internet.
 * Formato: NEGO.<payload base64>.<firma base64>, payload = JSON {c: cliente, e: emitida}.
 */
const CLAVE_PUBLICA_B64 = '+KpGc9goWP7qyYmONILdrMLehSu/YVemJRjayKVfdKM=';

/** Días de uso completo antes de exigir activación. */
export const DIAS_PRUEBA = 15;

export interface LicenciaValida {
  cliente: string;
  emitida: string;
}

function b64aBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Valida un código de activación. Devuelve los datos de la licencia si la firma
 * es auténtica, o null si el código es inválido o fue alterado.
 */
export function verificarCodigo(codigo: string): LicenciaValida | null {
  try {
    const limpio = codigo.trim();
    const partes = limpio.split('.');
    if (partes.length !== 3 || partes[0] !== 'NEGO') return null;
    const payload = b64aBytes(partes[1]);
    const firma = b64aBytes(partes[2]);
    const publica = b64aBytes(CLAVE_PUBLICA_B64);
    if (!nacl.sign.detached.verify(payload, firma, publica)) return null;
    const datos = JSON.parse(new TextDecoder().decode(payload)) as { c?: string; e?: string };
    if (!datos.c) return null;
    return { cliente: datos.c, emitida: datos.e ?? '' };
  } catch {
    return null;
  }
}
