import { describe, expect, test } from 'vitest';
import {
  cruzar, cruzarEnPartes, mismoRemitente, fraseDelAviso, leerRespuestaPagos, montoDeVenta, nombreCorto, saldoDe, sugerirVentas,
  type DomicilioCandidato, type PagoPendiente, type VentaCandidata,
} from './cruce-pagos';

const MIN = 60_000;
const AHORA = Date.parse('2026-12-12T19:00:00Z');
const LULO = 'forma-lulo';
const NEQUI = 'forma-nequi';

const pago = (p: Partial<PagoPendiente> = {}): PagoPendiente => ({ id: 'p1', monto: 25000, formaPosId: LULO, recibidoEn: AHORA, ...p });
const venta = (v: Partial<VentaCandidata> = {}): VentaCandidata => ({ id: 'v1', monto: 25000, formaPosId: LULO, fecha: AHORA - 2 * MIN, ...v });
const domi = (d: Partial<DomicilioCandidato> = {}): DomicilioCandidato => ({ id: 'd1', monto: 25000, formaPosId: null, creadoEn: AHORA - 40 * MIN, ...d });

describe('cruce de un pago con su venta', () => {
  test('una sola candidata → se asigna sola', () => {
    expect(cruzar([pago()], [venta()], [], AHORA)).toEqual([{ pagoId: 'p1', destino: { tipo: 'venta', id: 'v1' } }]);
  });

  test('dos ventas iguales → bandeja', () => {
    expect(cruzar([pago()], [venta(), venta({ id: 'v2', fecha: AHORA - 5 * MIN })], [], AHORA)).toEqual([]);
  });

  test('dos pagos iguales para una sola venta → bandeja (los dos)', () => {
    expect(cruzar([pago(), pago({ id: 'p2' })], [venta()], [], AHORA)).toEqual([]);
  });

  test('monto distinto → bandeja', () => {
    expect(cruzar([pago()], [venta({ monto: 25001 })], [], AHORA)).toEqual([]);
    expect(cruzar([pago({ monto: 24000 })], [venta()], [], AHORA)).toEqual([]);
  });

  test('otra forma de cobro, o el pago sin forma → bandeja', () => {
    expect(cruzar([pago()], [venta({ formaPosId: NEQUI })], [], AHORA)).toEqual([]);
    expect(cruzar([pago({ formaPosId: null })], [venta({ formaPosId: null })], [], AHORA)).toEqual([]);
  });

  test('venta de hace más de 15 min → bandeja', () => {
    expect(cruzar([pago()], [venta({ fecha: AHORA - 16 * MIN })], [], AHORA)).toEqual([]);
    expect(cruzar([pago()], [venta({ fecha: AHORA - 15 * MIN })], [], AHORA)).toHaveLength(1);
  });

  test('pago que llegó mucho antes que la venta → bandeja', () => {
    // La venta es de ahora, pero la plata llegó hace 20 min: no es de esa venta.
    expect(cruzar([pago({ recibidoEn: AHORA - 20 * MIN })], [venta({ fecha: AHORA })], [], AHORA)).toEqual([]);
  });

  test('venta ya asignada a otro pago no se reusa (no llega como candidata)', () => {
    // El repositorio solo manda ventas SIN pago: si v1 ya tiene pago, la única que queda es v2 con otro monto.
    expect(cruzar([pago()], [venta({ id: 'v2', monto: 9000 })], [], AHORA)).toEqual([]);
  });

  test('al registrar la venta DESPUÉS del pago, se cruza igual', () => {
    const llego = AHORA - 3 * MIN; // la plata llegó antes de cobrar
    const p = pago({ recibidoEn: llego });
    // Antes de la venta: nada.
    expect(cruzar([p], [], [], llego)).toEqual([]);
    // El cajero registra la venta a las AHORA: se asigna sola.
    expect(cruzar([p], [venta({ fecha: AHORA })], [], AHORA)).toEqual([{ pagoId: 'p1', destino: { tipo: 'venta', id: 'v1' } }]);
  });

  test('cada pago con su venta cuando los montos son distintos', () => {
    const r = cruzar(
      [pago(), pago({ id: 'p2', monto: 8000 })],
      [venta(), venta({ id: 'v2', monto: 8000 })],
      [],
      AHORA
    );
    expect(r).toEqual([
      { pagoId: 'p1', destino: { tipo: 'venta', id: 'v1' } },
      { pagoId: 'p2', destino: { tipo: 'venta', id: 'v2' } },
    ]);
  });

  test('lo que pagó el cliente incluye la propina y el domicilio', () => {
    expect(montoDeVenta({ total: 20000, propina: 2000, valorDomicilio: 3000 })).toBe(25000);
    expect(montoDeVenta({ total: 20000 })).toBe(20000);
  });
});

describe('venta con varios pagos (abono + resto)', () => {
  // Venta de $1.000 con un abono de $500 ya asignado (llegó hace 3 min).
  const abonada = venta({ monto: 1000, fecha: AHORA - 8 * MIN, pagado: 500, ultimoAbono: AHORA - 3 * MIN });

  test('el primer pago MENOR que la venta no se asigna solo (lo marca el cajero como abono)', () => {
    expect(cruzar([pago({ monto: 500 })], [venta({ monto: 1000 })], [], AHORA)).toEqual([]);
  });

  test('abono y luego el resto exacto → se cruza solo', () => {
    expect(cruzar([pago({ monto: 500 })], [abonada], [], AHORA)).toEqual([{ pagoId: 'p1', destino: { tipo: 'venta', id: 'v1' } }]);
  });

  test('abono y luego un resto distinto → bandeja', () => {
    expect(cruzar([pago({ monto: 400 })], [abonada], [], AHORA)).toEqual([]);
    expect(cruzar([pago({ monto: 600 })], [abonada], [], AHORA)).toEqual([]);
  });

  test('dos ventas con el mismo saldo → bandeja', () => {
    const otra = venta({ id: 'v2', monto: 2000, fecha: AHORA - 5 * MIN, pagado: 1500, ultimoAbono: AHORA - 2 * MIN });
    expect(cruzar([pago({ monto: 500 })], [abonada, otra], [], AHORA)).toEqual([]);
  });

  test('pago MAYOR que el saldo → nunca solo', () => {
    expect(cruzar([pago({ monto: 30000 })], [venta()], [], AHORA)).toEqual([]);
    expect(cruzar([pago({ monto: 1000 })], [abonada], [], AHORA)).toEqual([]);
  });

  test('la ventana cuenta desde el último abono', () => {
    const vieja = { ...abonada, fecha: AHORA - 40 * MIN, ultimoAbono: AHORA - 10 * MIN };
    expect(cruzar([pago({ monto: 500 })], [vieja], [], AHORA)).toHaveLength(1);
    expect(cruzar([pago({ monto: 500 })], [{ ...vieja, ultimoAbono: AHORA - 16 * MIN }], [], AHORA)).toEqual([]);
  });

  test('una venta ya completa no recibe otro pago', () => {
    expect(cruzar([pago({ monto: 500 })], [{ ...abonada, pagado: 1000 }], [], AHORA)).toEqual([]);
  });

  test('saldo con propina y domicilio', () => {
    const monto = montoDeVenta({ total: 20000, propina: 2000, valorDomicilio: 3000 });
    expect(saldoDe({ monto, pagado: 10000 })).toBe(15000);
    expect(cruzar([pago({ monto: 15000 })], [venta({ monto, pagado: 10000, ultimoAbono: AHORA - MIN })], [], AHORA)).toHaveLength(1);
    // Solo el total (sin propina ni domicilio) no es el saldo.
    expect(cruzar([pago({ monto: 10000 })], [venta({ monto, pagado: 10000, ultimoAbono: AHORA - MIN })], [], AHORA)).toEqual([]);
  });
});

describe('cruce con un domicilio que espera transferencia', () => {
  test('un solo domicilio por ese monto → se confirma el domicilio', () => {
    expect(cruzar([pago()], [], [domi()], AHORA)).toEqual([{ pagoId: 'p1', destino: { tipo: 'domicilio', id: 'd1' } }]);
  });

  test('domicilio con otra cuenta escogida → bandeja', () => {
    expect(cruzar([pago()], [], [domi({ formaPosId: NEQUI })], AHORA)).toEqual([]);
  });

  test('un domicilio y una venta de mostrador por el mismo monto → bandeja', () => {
    expect(cruzar([pago()], [venta()], [domi()], AHORA)).toEqual([]);
  });

  test('domicilio de hace más de 3 h → bandeja', () => {
    expect(cruzar([pago()], [], [domi({ creadoEn: AHORA - 181 * MIN })], AHORA)).toEqual([]);
  });
});

describe('lista para asignar a mano', () => {
  test('primero la que coincide, luego mismo monto, luego por hora', () => {
    const r = sugerirVentas(pago(), [
      venta({ id: 'lejos', monto: 3000, fecha: AHORA - 1 * MIN }),
      venta({ id: 'monto', monto: 25000, formaPosId: NEQUI }),
      venta({ id: 'exacta', fecha: AHORA - 30 * MIN }),
    ]);
    expect(r.map((v) => v.id)).toEqual(['exacta', 'monto', 'lejos']);
    expect(r[0].coincide).toBe(true);
    expect(r[1].coincide).toBe(false);
  });
});

describe('textos del aviso', () => {
  test('nombre corto como se dice en Colombia', () => {
    expect(nombreCorto('Yojhan Gonzalo Castro Sanchez')).toBe('Yojhan Castro');
    expect(nombreCorto('MARIA DE LOS ANGELES PEREZ GOMEZ')).toBe('Maria Perez');
    expect(nombreCorto('ana gómez')).toBe('Ana Gómez');
    expect(nombreCorto(null)).toBe('');
  });

  test('la frase de la voz', () => {
    expect(fraseDelAviso(1000, 'Yojhan Gonzalo Castro Sanchez')).toBe('Recibiste 1000 pesos de Yojhan Castro');
    expect(fraseDelAviso(25000, null)).toBe('Recibiste 25000 pesos');
  });
});

describe('respuesta de la web', () => {
  test('valida cada pago y descarta lo que no entiende', () => {
    const r = leerRespuestaPagos(
      {
        pagos: [
          {
            id: 'u1', banco: 'lulo', fuente: 'correo', referencia: '180199473', monto: 1000,
            remitente: 'Yojhan Gonzalo Castro Sanchez', recibido_en: '2026-12-13T00:27:55+00:00',
            forma_pos_id: 'forma-lulo', venta: null, asignado_por: null, origen_caja: null,
          },
          { id: 'u2', monto: -5, recibido_en: '2026-12-13T00:27:55+00:00' },
          { id: 'u3', monto: 5000, recibido_en: 'ayer' },
          { id: 'u4', monto: 5000, recibido_en: '2026-12-13T00:30:00Z', venta: 'v9', asignado_por: 'raro' },
        ],
        cursor: 123,
      },
      7
    );
    expect(r.cursor).toBe(123);
    expect(r.pagos.map((p) => p.id)).toEqual(['u1', 'u4']);
    expect(r.pagos[0]).toMatchObject({ monto: 1000, formaPosId: 'forma-lulo', venta: null, asignadoPor: null });
    expect(r.pagos[0].recibidoEn).toBe(Date.parse('2026-12-13T00:27:55Z'));
    expect(r.pagos[1]).toMatchObject({ venta: 'v9', asignadoPor: 'cajero' });
  });

  test('sin cursor válido se conserva el anterior', () => {
    expect(leerRespuestaPagos({ pagos: [] }, 7).cursor).toBe(7);
    expect(leerRespuestaPagos(null, 7)).toEqual({ pagos: [], cursor: 7 });
  });
});

describe('venta pagada en partes por la misma persona', () => {
  const YO = 'YOJHAN GONZALO CASTRO SANCHEZ';
  const v1000 = venta({ monto: 1000 });
  const p700 = pago({ id: 'p700', monto: 700, remitente: YO, recibidoEn: AHORA - MIN });
  const p300 = pago({ id: 'p300', monto: 300, remitente: 'Yojhan  Gonzalo Castro Sánchez', recibidoEn: AHORA });

  test('$700 + $300 de la misma persona completan la venta de $1.000', () => {
    expect(cruzarEnPartes([p700, p300], [v1000], AHORA)).toEqual([{ pagoIds: ['p700', 'p300'], ventaId: 'v1' }]);
  });

  test('un solo pago menor no se asigna', () => {
    expect(cruzarEnPartes([p700], [v1000], AHORA)).toEqual([]);
  });

  test('de dos personas distintas, o sin nombre, nunca se juntan', () => {
    expect(cruzarEnPartes([p700, { ...p300, remitente: 'Ana Ruiz' }], [v1000], AHORA)).toEqual([]);
    expect(cruzarEnPartes([{ ...p700, remitente: null }, { ...p300, remitente: null }], [v1000], AHORA)).toEqual([]);
  });

  test('si no suman exacto, o hay un tercer pago en la ventana → bandeja', () => {
    expect(cruzarEnPartes([p700, { ...p300, monto: 299 }], [v1000], AHORA)).toEqual([]);
    const p100 = pago({ id: 'p100', monto: 100, remitente: YO, recibidoEn: AHORA - 2 * MIN });
    expect(cruzarEnPartes([p700, p300, p100], [v1000], AHORA)).toEqual([]);
  });

  test('un pago viejo de la misma persona fuera de la ventana no estorba', () => {
    const viejo = pago({ id: 'viejo', monto: 100, remitente: YO, recibidoEn: AHORA - 40 * MIN });
    expect(cruzarEnPartes([p700, p300, viejo], [v1000], AHORA)).toEqual([{ pagoIds: ['p700', 'p300'], ventaId: 'v1' }]);
  });

  test('dos ventas de $1.000 esperando, otra forma o venta vieja → bandeja', () => {
    expect(cruzarEnPartes([p700, p300], [v1000, venta({ id: 'v2', monto: 1000, fecha: AHORA - 4 * MIN })], AHORA)).toEqual([]);
    expect(cruzarEnPartes([p700, p300], [venta({ monto: 1000, formaPosId: NEQUI })], AHORA)).toEqual([]);
    expect(cruzarEnPartes([p700, p300], [venta({ monto: 1000, fecha: AHORA - 16 * MIN })], AHORA)).toEqual([]);
  });

  test('cuenta lo ya abonado: $1.000 con $200 asignados se completa con $500 + $300', () => {
    const abonada = venta({ monto: 1000, pagado: 200, ultimoAbono: AHORA - 3 * MIN });
    expect(cruzarEnPartes([{ ...p700, id: 'p500', monto: 500 }, p300], [abonada], AHORA))
      .toEqual([{ pagoIds: ['p500', 'p300'], ventaId: 'v1' }]);
  });

  test('mismoRemitente ignora mayúsculas, tildes y espacios', () => {
    expect(mismoRemitente('  José   PÉREZ ')).toBe('jose perez');
    expect(mismoRemitente(null)).toBe('');
  });
});
