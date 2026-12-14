import {
  sqliteTable,
  text,
  integer,
  real,
} from 'drizzle-orm/sqlite-core';

export const business = sqliteTable('business', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  nombre: text('nombre').notNull(),
  nit: text('nit'),
  direccion: text('direccion'),
  telefono: text('telefono'),
  logoUrl: text('logo_url'),
  reciboConfig: text('recibo_config'),
  /** PRP-030 (0018): 'store' (tienda) | 'restaurant' | lo que mande la web. */
  tipoNegocio: text('tipo_negocio').notNull().default('store'),
  /** PRP-030 (0020): propina voluntaria sugerida en %. 0 = apagada. */
  propinaSugeridaPct: real('propina_sugerida_pct').notNull().default(10),
  /** PRP-030 (0022): meseros en el celular (servidor en la red del local). Apagado por defecto. */
  meserosCelular: integer('meseros_celular', { mode: 'boolean' }).notNull().default(false),
  /** PRP-033 (0024): valor del domicilio por defecto (el cajero lo cambia en cada uno). */
  valorDomicilio: real('valor_domicilio').notNull().default(0),
});

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  nombre: text('nombre').notNull(),
  pinHash: text('pin_hash').notNull(),
  rol: text('rol', { enum: ['admin', 'vendedor'] }).notNull().default('vendedor'),
  activo: integer('activo', { mode: 'boolean' }).notNull().default(true),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
  /** PRP-033 (0024): null = no es domiciliario; 'fijo' (empleado) | 'externo' (por carrera). */
  tipoDomiciliario: text('tipo_domiciliario', { enum: ['fijo', 'externo'] }),
});

export const categories = sqliteTable('categories', {
  id: text('id').primaryKey(),
  nombre: text('nombre').notNull(),
  /** Marca de cambio de catálogo, ms (0014). "Gana el último cambio" con la web. */
  catalogoAt: integer('catalogo_at', { mode: 'timestamp_ms' }),
  synced: integer('synced', { mode: 'boolean' }).notNull().default(false),
});

export const suppliers = sqliteTable('suppliers', {
  id: text('id').primaryKey(),
  nombre: text('nombre').notNull(),
  telefono: text('telefono'),
  contacto: text('contacto'),
  notas: text('notas'),
  /** Marca de cambio de catálogo, ms (0014). "Gana el último cambio" con la web. */
  catalogoAt: integer('catalogo_at', { mode: 'timestamp_ms' }),
  // synced=false → pendiente de subir a la nube (puente PRP-014).
  synced: integer('synced', { mode: 'boolean' }).notNull().default(false),
});

export const products = sqliteTable('products', {
  id: text('id').primaryKey(),
  codigoBarras: text('codigo_barras'),
  nombre: text('nombre').notNull(),
  categoriaId: text('categoria_id').references(() => categories.id),
  proveedorId: text('proveedor_id').references(() => suppliers.id),
  costo: real('costo').notNull().default(0),
  precio: real('precio').notNull(),
  stock: real('stock').notNull().default(0),
  stockMin: real('stock_min').notNull().default(0),
  activo: integer('activo', { mode: 'boolean' }).notNull().default(true),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
  /** Marca de cambio de catálogo, ms (0014). "Gana el último cambio" con la web. */
  catalogoAt: integer('catalogo_at', { mode: 'timestamp_ms' }),
  synced: integer('synced', { mode: 'boolean' }).notNull().default(false),
  /** PRP-030 (0018): false = plato; se vende sin descontar stock ni alertar. */
  manejaStock: integer('maneja_stock', { mode: 'boolean' }).notNull().default(true),
  /** PRP-030 (0019): carta del día. false = hoy no hay (no aparece al vender). Solo caja. */
  disponibleHoy: integer('disponible_hoy', { mode: 'boolean' }).notNull().default(true),
  /** PRP-030 (0019): "Sopa de hoy: ajiaco". Solo caja. */
  textoDelDia: text('texto_del_dia'),
  /** PRP-030 (0023): insumo de cocina (arroz, pollo…). No se vende; maneja stock. */
  esInsumo: integer('es_insumo', { mode: 'boolean' }).notNull().default(false),
  /**
   * PRP-030 (0023): unidad en que se muestra el insumo. El stock se guarda ENTERO
   * en la unidad base (kg→g, l→ml) y el costo por unidad base.
   */
  unidad: text('unidad', { enum: ['kg', 'g', 'l', 'ml', 'und'] }).notNull().default('und'),
});

/** PRP-030 (0019): grupo de opciones de un plato ("Proteína"). Solo caja, no se sincroniza. */
export const gruposOpciones = sqliteTable('grupos_opciones', {
  id: text('id').primaryKey(),
  productId: text('product_id').notNull().references(() => products.id),
  nombre: text('nombre').notNull(),
  obligatorio: integer('obligatorio', { mode: 'boolean' }).notNull().default(false),
  /** Cuántas opciones se pueden escoger (≥ 1). */
  maxEscoger: integer('max_escoger').notNull().default(1),
  orden: integer('orden').notNull().default(0),
});

/** PRP-030 (0019): una opción de un grupo ("Res", +$2.000). Solo caja, no se sincroniza. */
export const opciones = sqliteTable('opciones', {
  id: text('id').primaryKey(),
  grupoId: text('grupo_id').notNull().references(() => gruposOpciones.id),
  nombre: text('nombre').notNull(),
  precioExtra: real('precio_extra').notNull().default(0),
  /** false = hoy no hay ("hoy no hay cerdo"). */
  disponibleHoy: integer('disponible_hoy', { mode: 'boolean' }).notNull().default(true),
  orden: integer('orden').notNull().default(0),
});

export const customers = sqliteTable('customers', {
  id: text('id').primaryKey(),
  nombre: text('nombre').notNull(),
  telefono: text('telefono'),
  direccion: text('direccion'),
  notas: text('notas'),
  /** Marca de cambio de catálogo, ms (0014). "Gana el último cambio" con la web. */
  catalogoAt: integer('catalogo_at', { mode: 'timestamp_ms' }),
  synced: integer('synced', { mode: 'boolean' }).notNull().default(false),
});

/**
 * Las formas de cobro del negocio. Espejo de `payment_methods` en la web.
 *
 * El nombre es del dueño ("Nequi de Yojhan"); el TIPO es cerrado y es lo que
 * suman los reportes, así el POS y la web dan el mismo número por la misma plata.
 */
export const paymentMethods = sqliteTable('payment_methods', {
  id: text('id').primaryKey(),
  nombre: text('nombre').notNull(),
  tipo: text('tipo', {
    enum: ['efectivo', 'transferencia', 'tarjeta', 'fiado'],
  }).notNull(),
  /** Llave, número o celular: se le dicta al cliente y sale en el recibo. */
  referencia: text('referencia'),
  activo: integer('activo', { mode: 'boolean' }).notNull().default(true),
  predeterminado: integer('predeterminado', { mode: 'boolean' }).notNull().default(false),
  orden: integer('orden').notNull().default(0),
  updatedAt: integer('updated_at', { mode: 'timestamp' }),
  /** Marca de cambio de catálogo, ms (0014). "Gana el último cambio" con la web. */
  catalogoAt: integer('catalogo_at', { mode: 'timestamp_ms' }),
  synced: integer('synced', { mode: 'boolean' }).notNull().default(false),
});

export const sales = sqliteTable('sales', {
  id: text('id').primaryKey(),
  // Numeración corrida de facturas de venta (por instalación).
  consecutivo: integer('consecutivo'),
  fecha: integer('fecha', { mode: 'timestamp' }).notNull(),
  vendedorId: text('vendedor_id').references(() => users.id),
  clienteId: text('cliente_id').references(() => customers.id),
  total: real('total').notNull(),
  // El enum de siempre. Se conserva: es la historia y lo que hoy lee el puente.
  metodoPago: text('metodo_pago', {
    enum: ['efectivo', 'transferencia', 'credito'],
  }).notNull(),
  /** La forma de cobro concreta del catálogo. */
  metodoPagoId: text('metodo_pago_id').references(() => paymentMethods.id),
  /** El tipo, copiado del método: es lo que agrupan los reportes. */
  metodoTipo: text('metodo_tipo', {
    enum: ['efectivo', 'transferencia', 'tarjeta', 'fiado'],
  }),
  esCredito: integer('es_credito', { mode: 'boolean' }).notNull().default(false),
  synced: integer('synced', { mode: 'boolean' }).notNull().default(false),
  /** PRP-030 (0020): mesa cobrada ("Mesa 4"). null = venta de mostrador. */
  mesaNombre: text('mesa_nombre'),
  /** PRP-030 (0020): quien abrió la cuenta de la mesa. */
  meseroNombre: text('mesero_nombre'),
  /** PRP-030 (0020): propina voluntaria. NO está dentro de total (no es venta ni utilidad). */
  propina: real('propina').notNull().default(0),
  /** PRP-033 (0024): 'domicilio' o null (mostrador / mesa). */
  canal: text('canal', { enum: ['domicilio'] }),
  /** PRP-033 (0024): quién llevó el domicilio. */
  domiciliarioNombre: text('domiciliario_nombre'),
  /**
   * PRP-033 (0024): valor del domicilio. NO está dentro de total (como la propina).
   * Si es del negocio (domiciliario fijo) suma en ventas y utilidad; si es del
   * domiciliario (externo) no suma en nada.
   */
  valorDomicilio: real('valor_domicilio').notNull().default(0),
  valorDomicilioDe: text('valor_domicilio_de', { enum: ['negocio', 'domiciliario'] }),
  /**
   * PRP-032 (0029): null = venta normal. 'esperando' = se cobró con una forma que
   * se confirma por correo y aún no llega el pago (no cuenta como cobrada).
   */
  estadoPago: text('estado_pago', { enum: ['esperando', 'confirmada', 'anulada'] }),
  confirmadoPor: text('confirmado_por', { enum: ['auto', 'cajero', 'otra_forma', 'admin'] }),
  /** Cuándo se confirmó o se anuló (ms). */
  confirmadoAt: integer('confirmado_at', { mode: 'timestamp_ms' }),
  /** El admin que la confirmó con su PIN. */
  confirmadoAdminId: text('confirmado_admin_id'),
  /** La forma por transferencia que se esperaba, si al final se cobró de otra forma. */
  formaEsperadaId: text('forma_esperada_id'),
});

export const saleItems = sqliteTable('sale_items', {
  id: text('id').primaryKey(),
  saleId: text('sale_id').notNull().references(() => sales.id),
  productId: text('product_id').notNull().references(() => products.id),
  cantidad: real('cantidad').notNull(),
  precioUnit: real('precio_unit').notNull(),
  /** Costo del producto al momento de vender (0011). null en datos muy viejos sin producto. */
  costoUnit: real('costo_unit'),
  subtotal: real('subtotal').notNull(),
  synced: integer('synced', { mode: 'boolean' }).notNull().default(false),
  /** PRP-030 (0019): opciones escogidas como texto ("Fríjol · Res (+$ 2.000)"). null = sin opciones. */
  detalle: text('detalle'),
});

export const expenses = sqliteTable('expenses', {
  id: text('id').primaryKey(),
  consecutivo: integer('consecutivo'),
  metodoPagoId: text('metodo_pago_id').references(() => paymentMethods.id),
  metodoTipo: text('metodo_tipo', {
    enum: ['efectivo', 'transferencia', 'tarjeta', 'fiado'],
  }),
  fecha: integer('fecha', { mode: 'timestamp' }).notNull(),
  categoria: text('categoria').notNull(),
  monto: real('monto').notNull(),
  descripcion: text('descripcion'),
  vendedorId: text('vendedor_id').references(() => users.id),
  synced: integer('synced', { mode: 'boolean' }).notNull().default(false),
});

export const credits = sqliteTable('credits', {
  id: text('id').primaryKey(),
  clienteId: text('cliente_id').notNull().references(() => customers.id),
  saleId: text('sale_id').references(() => sales.id),
  montoTotal: real('monto_total').notNull(),
  saldo: real('saldo').notNull(),
  estado: text('estado', { enum: ['activo', 'pagado'] }).notNull().default('activo'),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
  synced: integer('synced', { mode: 'boolean' }).notNull().default(false),
  /** PRP-029 · Fase 7 (0016). null = fiado de esta caja; 'web' / 'C2' = bajó de la nube. */
  origen: text('origen'),
  /** Abonado en la web sin detalle de cada abono (fiados viejos). Cuenta como pagado. */
  abonadoPrevio: real('abonado_previo').notNull().default(0),
  /** "Pagó de más": abonos de la caja y de la web que juntos superan la deuda. */
  aFavor: real('a_favor').notNull().default(0),
  /** El dueño borró el fiado en la web: ya no se cobra. */
  anuladoAt: integer('anulado_at', { mode: 'timestamp' }),
  descripcion: text('descripcion'),
});

export const creditPayments = sqliteTable('credit_payments', {
  id: text('id').primaryKey(),
  creditId: text('credit_id').notNull().references(() => credits.id),
  fecha: integer('fecha', { mode: 'timestamp' }).notNull(),
  monto: real('monto').notNull(),
  vendedorId: text('vendedor_id').references(() => users.id),
  synced: integer('synced', { mode: 'boolean' }).notNull().default(false),
  /** PRP-029 · Fase 7 (0016). null = lo cobró esta caja; 'web' / 'C2' = llegó de la nube (no es efectivo de aquí). */
  origen: text('origen'),
  /** Rechazos seguidos de la web por "fiado no encontrado" (0017); al tope deja de rescatarse. */
  intentos: integer('intentos').notNull().default(0),
});

export const returns = sqliteTable('returns', {
  id: text('id').primaryKey(),
  saleId: text('sale_id').notNull().references(() => sales.id),
  productId: text('product_id').notNull().references(() => products.id),
  cantidad: real('cantidad').notNull(),
  fecha: integer('fecha', { mode: 'timestamp' }).notNull(),
  motivo: text('motivo'),
  vendedorId: text('vendedor_id').references(() => users.id),
  synced: integer('synced', { mode: 'boolean' }).notNull().default(false),
  /** PRP-030 (0019): la línea devuelta. null = devolución vieja (se reparte por producto). */
  saleItemId: text('sale_item_id').references(() => saleItems.id),
});

export const wastage = sqliteTable('wastage', {
  id: text('id').primaryKey(),
  productId: text('product_id').notNull().references(() => products.id),
  cantidad: real('cantidad').notNull(),
  motivo: text('motivo'),
  fecha: integer('fecha', { mode: 'timestamp' }).notNull(),
  vendedorId: text('vendedor_id').references(() => users.id),
  synced: integer('synced', { mode: 'boolean' }).notNull().default(false),
});

export const quotes = sqliteTable('quotes', {
  id: text('id').primaryKey(),
  consecutivo: integer('consecutivo'),
  clienteNombre: text('cliente_nombre'),
  items: text('items').notNull(),
  total: real('total').notNull(),
  fecha: integer('fecha', { mode: 'timestamp' }).notNull(),
  vigencia: integer('vigencia', { mode: 'timestamp' }),
  convertidaASale: integer('convertida_a_sale', { mode: 'boolean' }).default(false),
  synced: integer('synced', { mode: 'boolean' }).notNull().default(false),
});

export const cashBase = sqliteTable('cash_base', {
  id: text('id').primaryKey(),
  // fecha NULL = base predeterminada (todos los días); con fecha = ajuste de ese día.
  fecha: integer('fecha', { mode: 'timestamp' }),
  monto: real('monto').notNull(),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
});

export const cashCounts = sqliteTable('cash_counts', {
  id: text('id').primaryKey(),
  fecha: integer('fecha', { mode: 'timestamp' }).notNull(),
  base: real('base').notNull(),
  ventasEfectivo: real('ventas_efectivo').notNull(),
  // Foto completa del desglose (0007): los abonos suman al cajón, las devoluciones restan.
  abonos: real('abonos').notNull().default(0),
  devoluciones: real('devoluciones').notNull().default(0),
  gastos: real('gastos').notNull(),
  esperado: real('esperado').notNull(),
  contado: real('contado').notNull(),
  diferencia: real('diferencia').notNull(),
  vendedorId: text('vendedor_id').references(() => users.id),
  nota: text('nota'),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
  /** PRP-030 (0020): propinas cobradas en efectivo (suman al cajón, no a ventas). */
  propinas: real('propinas').notNull().default(0),
  /** PRP-033 (0024): neto que entró por cuadres de domicilios (entregado − bases que habían salido). */
  domicilios: real('domicilios').notNull().default(0),
});

export const syncOutbox = sqliteTable('sync_outbox', {
  id: text('id').primaryKey(),
  tabla: text('tabla').notNull(),
  operacion: text('operacion', { enum: ['insert', 'update', 'delete'] }).notNull(),
  payload: text('payload').notNull(),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
  sincronizado: integer('sincronizado', { mode: 'boolean' }).notNull().default(false),
});

// Licencia del programa (1 sola fila, id=1). Sin activar = días de prueba
// contados desde primer_uso. El código se valida offline (firma Ed25519).
export const license = sqliteTable('license', {
  id: integer('id').primaryKey(),
  codigo: text('codigo'),
  cliente: text('cliente'),
  activadaAt: integer('activada_at', { mode: 'timestamp' }),
  primerUso: integer('primer_uso', { mode: 'timestamp' }).notNull(),
});

// Vínculo del local con su empresa en la nube (1 sola fila, id=1). Puente PRP-014.
export const cloudLink = sqliteTable('cloud_link', {
  id: integer('id').primaryKey(),
  companyId: text('company_id').notNull(),
  companyName: text('company_name'),
  serviceToken: text('service_token').notNull(),
  vinculadoAt: integer('vinculado_at', { mode: 'timestamp' }).notNull(),
  ultimaSync: integer('ultima_sync', { mode: 'timestamp' }),
  /** Serie de esta caja en la empresa (C1, C2…). La asigna la web (PRP-029). */
  serie: text('serie'),
  /** Id de la foto de arranque congelada, mientras espera subir (0013). */
  arranqueId: text('arranque_id'),
  /** Cuándo la web confirmó el arranque. Desde ahí el stock viaja solo como deltas. */
  arranqueAt: integer('arranque_at', { mode: 'timestamp' }),
  /** Cursores de la bajada (0014): los da la web, la caja solo los devuelve. */
  bajadaCatalogo: integer('bajada_catalogo').notNull().default(0),
  bajadaStock: integer('bajada_stock').notNull().default(0),
  bajadaBorrados: integer('bajada_borrados').notNull().default(0),
  /** Hora del SERVIDOR de la última bajada (ISO), no la del PC. */
  bajadaAt: text('bajada_at'),
  /** PRP-029 · Fase 6: formato del recibo bajado de la web (JSON) y su huella. */
  reciboWeb: text('recibo_web'),
  reciboMarca: text('recibo_marca'),
  /** PRP-029 · Fase 7: cursor de la bajada de fiados (0016). */
  bajadaFiados: integer('bajada_fiados').notNull().default(0),
  /** PRP-034 (0025): la web dice si el módulo Controles está activo para esta empresa. */
  controlesActivo: integer('controles_activo', { mode: 'boolean' }).notNull().default(false),
  /** PRP-032 (0028): cursor de la bajada de pagos recibidos. */
  bajadaPagos: integer('bajada_pagos').notNull().default(0),
});

/**
 * Libro de movimientos de stock (0013). Todo lo que cambia products.stock deja
 * aquí su fila en la MISMA transacción. Es lo que sube a la nube (no el total).
 * synced: 0 pendiente · 1 subido · 2 subiendo · 3 detenido · 4 dentro del arranque.
 * Entero (no booleano) por esos estados extra.
 */
export const stockMovements = sqliteTable('stock_movements', {
  id: text('id').primaryKey(),
  productId: text('product_id').notNull().references(() => products.id),
  delta: real('delta').notNull(),
  motivo: text('motivo', {
    enum: ['venta', 'devolucion', 'merma', 'entrada', 'ajuste', 'arranque'],
  }).notNull(),
  referencia: text('referencia'),
  fecha: integer('fecha', { mode: 'timestamp' }).notNull(),
  synced: integer('synced').notNull().default(0),
  intentos: integer('intentos').notNull().default(0),
  /** Última razón con que la web lo rechazó. */
  error: text('error'),
});

/**
 * Movimientos de stock de la web (y de otras cajas) ya sumados aquí (0014).
 * Sirve para que un movimiento que baja dos veces se sume una sola. Nunca sube.
 */
export const movimientosWeb = sqliteTable('movimientos_web', {
  id: text('id').primaryKey(),
  productId: text('product_id').notNull(),
  delta: real('delta').notNull(),
  seq: integer('seq'),
  aplicadoAt: integer('aplicado_at', { mode: 'timestamp_ms' }).notNull(),
});

/** Foto del stock congelada para el arranque (0013). */
export const arranqueFoto = sqliteTable('arranque_foto', {
  productId: text('product_id').primaryKey(),
  stock: real('stock').notNull(),
});

// Id estable de esta caja (1 sola fila, id=1). Sobrevive a desconectarla: con
// él la web la reconoce al re-vincularla y le conserva su serie (PRP-029).
export const cajaIdentidad = sqliteTable('caja_identidad', {
  id: integer('id').primaryKey(),
  cajaId: text('caja_id').notNull(),
});

/** PRP-030 (0020): mesas del local. Solo caja, no se sincroniza. */
export const mesas = sqliteTable('mesas', {
  id: text('id').primaryKey(),
  nombre: text('nombre').notNull(),
  orden: integer('orden').notNull().default(0),
  activa: integer('activa', { mode: 'boolean' }).notNull().default(true),
});

/**
 * PRP-030 (0020): la cuenta de una mesa. Una sola 'abierto' por mesa (índice único).
 * PRP-033 (0024): o un domicilio (tipo 'domicilio', sin mesa).
 */
export const pedidos = sqliteTable('pedidos', {
  id: text('id').primaryKey(),
  /** null solo en un domicilio. */
  mesaId: text('mesa_id').references(() => mesas.id),
  meseroId: text('mesero_id').references(() => users.id),
  estado: text('estado', { enum: ['abierto', 'cobrado', 'anulado'] }).notNull().default('abierto'),
  ventaId: text('venta_id').references(() => sales.id),
  abiertoAt: integer('abierto_at', { mode: 'timestamp_ms' }).notNull(),
  cerradoAt: integer('cerrado_at', { mode: 'timestamp_ms' }),
  tipo: text('tipo', { enum: ['mesa', 'domicilio'] }).notNull().default('mesa'),
});

/** PRP-030 (0020): platos de una cuenta. */
export const pedidoItems = sqliteTable('pedido_items', {
  id: text('id').primaryKey(),
  pedidoId: text('pedido_id').notNull().references(() => pedidos.id),
  productId: text('product_id').notNull().references(() => products.id),
  cantidad: real('cantidad').notNull(),
  /** Precio unitario con los extras de las opciones ya sumados. */
  precioUnit: real('precio_unit').notNull(),
  /** Mismo formato que sale_items.detalle. */
  detalle: text('detalle'),
  /** "sin cebolla". */
  nota: text('nota'),
  estado: text('estado', { enum: ['borrador', 'enviado', 'anulado'] }).notNull().default('borrador'),
  enviadoAt: integer('enviado_at', { mode: 'timestamp_ms' }),
  anuladoPor: text('anulado_por').references(() => users.id),
  motivoAnulacion: text('motivo_anulacion'),
  anuladoAt: integer('anulado_at', { mode: 'timestamp_ms' }),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  /** PRP-030 (0021): en qué comanda salió a cocina. */
  comandaId: text('comanda_id'),
});

/** PRP-030 (0021): la impresora de cocina (de red). Una sola en uso: id 'cocina'. */
export const impresoras = sqliteTable('impresoras', {
  id: text('id').primaryKey(),
  nombre: text('nombre').notNull().default('Cocina'),
  ip: text('ip').notNull(),
  puerto: integer('puerto').notNull().default(9100),
  anchoMm: integer('ancho_mm').notNull().default(80),
  activa: integer('activa', { mode: 'boolean' }).notNull().default(true),
});

/** PRP-030 (0021): cola de comandas; el trabajador en Rust imprime las pendientes. */
export const comandas = sqliteTable('comandas', {
  id: text('id').primaryKey(),
  pedidoId: text('pedido_id').notNull().references(() => pedidos.id),
  tipo: text('tipo', { enum: ['nueva', 'adicion', 'anulado'] }).notNull(),
  /** El papel ya armado (con marcas "## ", "!! ", "--"; ver lib/comanda.ts). */
  texto: text('texto').notNull(),
  impresa: integer('impresa', { mode: 'boolean' }).notNull().default(false),
  intentos: integer('intentos').notNull().default(0),
  ultimoError: text('ultimo_error'),
  /** Reimpresión de otra comanda. */
  copiaDe: text('copia_de'),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  impresaAt: integer('impresa_at', { mode: 'timestamp_ms' }),
});

/**
 * PRP-030 (0023): una línea de "Salida a cocina" (insumo que salió de la bodega).
 * Cantidad en unidad base y costo por unidad base del momento. Solo caja: a la
 * web sube el movimiento de stock, no esta tabla.
 */
export const salidasCocina = sqliteTable('salidas_cocina', {
  id: text('id').primaryKey(),
  productId: text('product_id').notNull().references(() => products.id),
  cantidad: integer('cantidad').notNull(),
  costoUnit: real('costo_unit').notNull(),
  fecha: integer('fecha', { mode: 'timestamp' }).notNull(),
  usuarioId: text('usuario_id').references(() => users.id),
  anulada: integer('anulada', { mode: 'boolean' }).notNull().default(false),
  anuladaPor: text('anulada_por').references(() => users.id),
  anuladaAt: integer('anulada_at', { mode: 'timestamp_ms' }),
});

/** PRP-033 (0024): un cuadre de domiciliario (foto de lo esperado y lo contado). */
export const cuadresDomiciliario = sqliteTable('cuadres_domiciliario', {
  id: text('id').primaryKey(),
  domiciliarioId: text('domiciliario_id').notNull().references(() => users.id),
  domicilios: integer('domicilios').notNull(),
  base: real('base').notNull(),
  efectivoCobrado: real('efectivo_cobrado').notNull(),
  pagoDomiciliario: real('pago_domiciliario').notNull(),
  efectivoEsperado: real('efectivo_esperado').notNull(),
  efectivoEntregado: real('efectivo_entregado').notNull(),
  diferencia: real('diferencia').notNull(),
  transferencias: real('transferencias').notNull().default(0),
  transferenciasSinConfirmar: integer('transferencias_sin_confirmar').notNull().default(0),
  cerradoPor: text('cerrado_por').references(() => users.id),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
});

/** PRP-033 (0024): datos de entrega de un pedido tipo 'domicilio'. Tiempos en ms. */
export const domicilios = sqliteTable('domicilios', {
  id: text('id').primaryKey(),
  pedidoId: text('pedido_id').notNull().references(() => pedidos.id),
  clienteId: text('cliente_id').references(() => customers.id),
  nombre: text('nombre').notNull(),
  telefono: text('telefono').notNull(),
  direccion: text('direccion').notNull(),
  indicaciones: text('indicaciones'),
  domiciliarioId: text('domiciliario_id').references(() => users.id),
  formaPago: text('forma_pago', { enum: ['efectivo', 'transferencia'] }).notNull(),
  metodoPagoId: text('metodo_pago_id').references(() => paymentMethods.id),
  pagaCon: real('paga_con'),
  baseCambio: real('base_cambio').notNull().default(0),
  valorDomicilio: real('valor_domicilio').notNull().default(0),
  valorDomicilioDe: text('valor_domicilio_de', { enum: ['negocio', 'domiciliario'] }),
  estado: text('estado', {
    enum: ['preparando', 'en_calle', 'entregado', 'no_entregado', 'liquidado', 'anulado'],
  }).notNull().default('preparando'),
  motivo: text('motivo'),
  anuladoPor: text('anulado_por').references(() => users.id),
  /** Enganche del PRP-032: el pago del confirmador que confirmó la transferencia. */
  pagoId: text('pago_id'),
  pagoConfirmadoPor: text('pago_confirmado_por', { enum: ['auto', 'domiciliario', 'cajero'] }),
  salioAt: integer('salio_at', { mode: 'timestamp_ms' }),
  entregadoAt: integer('entregado_at', { mode: 'timestamp_ms' }),
  liquidadoAt: integer('liquidado_at', { mode: 'timestamp_ms' }),
  anuladoAt: integer('anulado_at', { mode: 'timestamp_ms' }),
  cuadreId: text('cuadre_id').references(() => cuadresDomiciliario.id),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
});

/** PRP-034 (0025): equipos del cliente ("Samsung LCD 32"). Clave de negocio: nombreNorm. */
export const equiposControl = sqliteTable('equipos_control', {
  id: text('id').primaryKey(),
  nombre: text('nombre').notNull(),
  nombreNorm: text('nombre_norm').notNull().unique(),
  marca: text('marca').notNull().default(''),
  pendiente: integer('pendiente', { mode: 'boolean' }).notNull().default(true),
});

/** PRP-034: qué control (producto) sirve a qué equipo. base_* = lo que dijo la web. */
export const controlEquipo = sqliteTable('control_equipo', {
  productId: text('product_id').notNull().references(() => products.id),
  equipoId: text('equipo_id').notNull().references(() => equiposControl.id),
  baseSirvio: integer('base_sirvio').notNull().default(0),
  baseFallo: integer('base_fallo').notNull().default(0),
  pendiente: integer('pendiente', { mode: 'boolean' }).notNull().default(true),
});

/** PRP-034: cada "Le sirvió / No le sirvió" de esta caja. synced=false hasta que la web lo confirma. */
export const controlIntentos = sqliteTable('control_intentos', {
  id: text('id').primaryKey(),
  productId: text('product_id').notNull().references(() => products.id),
  equipoId: text('equipo_id').notNull().references(() => equiposControl.id),
  sirvio: integer('sirvio', { mode: 'boolean' }).notNull(),
  at: integer('at', { mode: 'timestamp_ms' }).notNull(),
  synced: integer('synced', { mode: 'boolean' }).notNull().default(false),
});

/** PRP-034 (0026): foto reducida (para verla sin internet) y precio mayorista de cada control. */
export const controlProducto = sqliteTable('control_producto', {
  productId: text('product_id').primaryKey().references(() => products.id),
  imagenUrl: text('imagen_url'),
  imagenData: text('imagen_data'),
  imagenDe: text('imagen_de'),
  mayorista: integer('mayorista').notNull().default(0),
});

/** 0027: foto reducida de cada producto (miniatura del carrito), la misma idea que controlProducto. */
export const productoFoto = sqliteTable('producto_foto', {
  productId: text('product_id').primaryKey().references(() => products.id),
  imagenUrl: text('imagen_url'),
  imagenData: text('imagen_data'),
  imagenDe: text('imagen_de'),
});

/**
 * PRP-032 (0028): transferencias que la web confirmó leyendo el correo del banco.
 * La caja las baja, avisa una vez y las cruza con la venta. Tiempos en ms.
 */
export const pagosRecibidos = sqliteTable('pagos_recibidos', {
  id: text('id').primaryKey(),
  banco: text('banco').notNull(),
  fuente: text('fuente').notNull(),
  referencia: text('referencia'),
  monto: real('monto').notNull(),
  remitente: text('remitente'),
  recibidoEn: integer('recibido_en', { mode: 'timestamp_ms' }).notNull(),
  formaPosId: text('forma_pos_id'),
  ventaId: text('venta_id'),
  asignadoPor: text('asignado_por', { enum: ['auto', 'cajero'] }),
  asignadoSubido: integer('asignado_subido', { mode: 'boolean' }).notNull().default(false),
  sinVenta: integer('sin_venta', { mode: 'boolean' }).notNull().default(false),
  anunciado: integer('anunciado', { mode: 'boolean' }).notNull().default(false),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
});

/** PRP-032 (0028): ventas esperando transferencia que ya se avisaron como "siguen sin pago". */
export const ventasEsperaAvisada = sqliteTable('ventas_espera_avisada', {
  ventaId: text('venta_id').primaryKey(),
  avisadaAt: integer('avisada_at', { mode: 'timestamp_ms' }).notNull(),
});

/** PRP-032 (0029): el tono de los 5 min ya sonó para esta venta (una sola vez). */
export const ventasEsperaTono = sqliteTable('ventas_espera_tono', {
  ventaId: text('venta_id').primaryKey(),
  sonadoAt: integer('sonado_at', { mode: 'timestamp_ms' }).notNull(),
});

/** PRP-032 (0029): ventas que esperaban pago y se anularon (quién, cuándo, por qué). */
export const ventasAnuladas = sqliteTable('ventas_anuladas', {
  ventaId: text('venta_id').primaryKey(),
  anuladaAt: integer('anulada_at', { mode: 'timestamp_ms' }).notNull(),
  vendedorId: text('vendedor_id'),
  motivo: text('motivo'),
});
