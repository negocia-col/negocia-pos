/**
 * Hash y verificación de PIN con PBKDF2 (Web Crypto API, nativo del webview).
 * NUNCA se guarda el PIN en texto plano (anti-patrón del proyecto).
 * Formato almacenado: `pbkdf2$<iteraciones>$<salt_hex>$<hash_hex>`
 */

const ITERATIONS = 120_000;
const KEY_BITS = 256;

function bufToHex(buf: Uint8Array): string {
  return Array.from(buf)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBuf(hex: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

async function derive(
  pin: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number
): Promise<string> {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(pin),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    keyMaterial,
    KEY_BITS
  );
  return bufToHex(new Uint8Array(bits));
}

/**
 * Revisa si el PIN es demasiado fácil de adivinar. Devuelve un mensaje para
 * mostrar al usuario, o null si el PIN es aceptable. Bloquea repetidos (1111)
 * y secuencias (1234 / 4321), que son por lejos los más usados.
 */
export function pinDebil(pin: string): string | null {
  if (!/^\d{4,6}$/.test(pin)) return 'El PIN debe tener entre 4 y 6 dígitos.';
  if (/^(\d)\1+$/.test(pin)) return 'Ese PIN es muy fácil de adivinar (todos los dígitos iguales).';
  if ('0123456789'.includes(pin) || '9876543210'.includes(pin)) {
    return 'Evita secuencias como 1234 o 4321, son fáciles de adivinar.';
  }
  return null;
}

export async function hashPin(pin: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derive(pin, salt, ITERATIONS);
  return `pbkdf2$${ITERATIONS}$${bufToHex(salt)}$${hash}`;
}

export async function verifyPin(pin: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;
  const iterations = parseInt(parts[1], 10);
  const salt = hexToBuf(parts[2]);
  const expected = parts[3];
  const actual = await derive(pin, salt, iterations);
  return actual === expected;
}
