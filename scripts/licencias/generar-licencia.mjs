#!/usr/bin/env node
/**
 * Generador PRIVADO de códigos de licencia de NegocIA POS.
 * Uso:  node scripts/licencias/generar-licencia.mjs "Tienda Doña Marta"
 *
 * Lee la clave privada de ~/.negocia-pos-licencias/clave-privada.txt
 * (NUNCA está en el repo). El código resultante se activa en la app
 * sin internet: la app trae la clave pública y verifica la firma.
 */
import nacl from 'tweetnacl';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';

const cliente = process.argv[2];
if (!cliente) {
  console.error('Uso: node scripts/licencias/generar-licencia.mjs "Nombre del cliente"');
  process.exit(1);
}

const rutaClave = `${homedir()}/.negocia-pos-licencias/clave-privada.txt`;
let secreta;
try {
  secreta = Buffer.from(readFileSync(rutaClave, 'utf8').trim(), 'base64');
} catch {
  console.error(`No se encontró la clave privada en ${rutaClave}`);
  process.exit(1);
}

const payload = Buffer.from(
  JSON.stringify({ c: cliente, e: new Date().toISOString().slice(0, 10) })
);
const firma = nacl.sign.detached(new Uint8Array(payload), new Uint8Array(secreta));
const codigo = `NEGO.${payload.toString('base64')}.${Buffer.from(firma).toString('base64')}`;

console.log('\nCliente :', cliente);
console.log('Código de activación (envíaselo tal cual):\n');
console.log(codigo + '\n');
