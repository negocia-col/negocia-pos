/**
 * La caja no pudo hablar con la nube (sin internet, internet cortado a mitad o
 * la web no responde). NO es una falla: la caja sigue vendiendo y el motor de
 * sincronización reintenta solo, con calma. Se distingue de los errores de
 * verdad (la nube rechazó algo) para no mostrar avisos alarmantes.
 */
export const MENSAJE_SIN_CONEXION = 'No hay internet o no se pudo contactar a NegocIA.';

export class SinConexion extends Error {
  constructor(mensaje: string = MENSAJE_SIN_CONEXION) {
    super(mensaje);
    this.name = 'SinConexion';
  }
}
