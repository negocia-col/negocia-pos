import { useEffect, useMemo, useState } from 'react';
import {
  listarProductos,
  buscarPorCodigoBarras,
  soloVendibles,
  type Producto,
} from '@/features/inventario/services/products-repo';
import { listarClientes, type Cliente } from '@/features/clientes/services/customers-repo';
import {
  metodoLegacy,
  registrarVenta,
  type MetodoPago,
  type VentaRegistrada,
} from '../services/sales-repo';
import { BarcodeInput } from '@/shared/components/barcode-input';
import { formatoCOP } from '@/shared/lib/format';
import { useAuthStore } from '@/features/auth/store/auth-store';
import { useCartStore } from '../store/cart-store';
import { VozBar } from '@/features/voz/voz-bar';
import { ReceiptModal } from './receipt-modal';
import { CustomerSearch } from '@/features/clientes/components/customer-search';
import { CustomersManager } from '@/features/clientes/components/customers-manager';
import {
  listarFormasDeCobro,
  type FormaDeCobro,
} from '@/features/negocio/services/payment-methods-repo';
import { CartRow, ProductoCard } from './cart-items';
import { listarFotosProductos } from '../services/fotos-productos';
import { useEsRestaurante } from '@/features/negocio/store/tipo-negocio-store';
import { gruposPorProducto } from '@/features/restaurante/services/opciones-repo';
import { SelectorOpciones } from '@/features/restaurante/components/selector-opciones';
import { armarDetalle, type GrupoOpciones, type LineaConOpciones } from '@/features/restaurante/lib/opciones';
import { agregarAlCarrito, claveDe, unidadesEnCarrito } from '../lib/carrito';

/** Plato esperando que el cajero escoja sus opciones. */
interface Eligiendo {
  producto: Producto;
  cantidad: number;
  precio: number | null;
}

/** Tope de tarjetas en pantalla: con muchos productos, dibujarlas todas trababa la caja. */
const MAX_TARJETAS = 60;

export function SalesView() {
  const vendedor = useAuthStore((s) => s.vendedorActivo);
  const [productos, setProductos] = useState<Producto[]>([]);
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [filtro, setFiltro] = useState('');
  const carrito = useCartStore((s) => s.carrito);
  const setCarrito = useCartStore((s) => s.setCarrito);
  const clienteId = useCartStore((s) => s.clienteId);
  const setClienteId = useCartStore((s) => s.setClienteId);
  const formaId = useCartStore((s) => s.formaId);
  const setFormaId = useCartStore((s) => s.setFormaId);
  const limpiarVenta = useCartStore((s) => s.limpiar);
  const [formas, setFormas] = useState<FormaDeCobro[]>([]);
  // La forma activa: la elegida si sigue en la lista; si no, la predeterminada; si no, la primera.
  const forma: FormaDeCobro | null =
    formas.find((f) => f.id === formaId) ?? formas.find((f) => f.predeterminado) ?? formas[0] ?? null;
  const setForma = (f: FormaDeCobro) => setFormaId(f.id);
  // Lo que se guarda en la columna de siempre, derivado del tipo de la forma.
  const metodoPago: MetodoPago = forma ? metodoLegacy(forma.tipo) : 'efectivo';
  const [cobrando, setCobrando] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [recibo, setRecibo] = useState<VentaRegistrada | null>(null);
  const [reciboCliente, setReciboCliente] = useState<string | null>(null);
  // La forma con la que se cobró ESTA venta. Se guarda aparte porque al terminar
  // el cobro `forma` vuelve a la preferida para la siguiente venta.
  const [reciboForma, setReciboForma] = useState<FormaDeCobro | null>(null);
  const [gestionarClientes, setGestionarClientes] = useState(false);
  // PRP-030: en modo restaurante, la carta de hoy y las opciones de cada plato.
  const esRestaurante = useEsRestaurante();
  const [grupos, setGrupos] = useState<Map<string, GrupoOpciones[]>>(new Map());
  const [eligiendo, setEligiendo] = useState<Eligiendo | null>(null);
  const [fotos, setFotos] = useState<Map<string, string>>(new Map());

  async function recargarFormas() {
    setFormas(await listarFormasDeCobro(true));
  }

  async function recargarProductos() {
    // PRP-030 f6: los insumos de cocina no se venden (ni al buscar ni por voz).
    setProductos(soloVendibles(await listarProductos()));
    // Miniaturas del carrito: si falla la lectura, el carrito sigue funcionando sin fotos.
    listarFotosProductos().then(setFotos, () => undefined);
  }
  async function recargarClientes() {
    setClientes(await listarClientes());
  }
  useEffect(() => {
    recargarProductos();
    recargarClientes();
    recargarFormas();
  }, []);
  useEffect(() => {
    if (esRestaurante) gruposPorProducto().then(setGrupos, (e: unknown) => setAviso(String(e)));
    else setGrupos(new Map());
  }, [esRestaurante]);

  // PRP-030: en modo restaurante lo que hoy no hay no se ofrece (ni al buscar ni por voz).
  const vendibles = useMemo(
    () => (esRestaurante ? productos.filter((p) => p.disponibleHoy) : productos),
    [productos, esRestaurante]
  );

  const visibles = useMemo(() => {
    const q = filtro.trim().toLowerCase();
    if (!q) return vendibles;
    return vendibles.filter(
      (p) =>
        p.nombre.toLowerCase().includes(q) ||
        (p.codigoBarras?.toLowerCase().includes(q) ?? false)
    );
  }, [vendibles, filtro]);

  const total = useMemo(
    () => carrito.reduce((acc, it) => acc + it.cantidad * it.precioUnit, 0),
    [carrito]
  );

  /** Stock disponible descontando lo que ya está en el carrito (todas sus líneas). */
  function disponible(p: Producto): number {
    // PRP-030: un plato no se agota (no maneja inventario).
    if (!p.manejaStock) return Infinity;
    return p.stock - unidadesEnCarrito(carrito, p.id);
  }

  function agregar(p: Producto, cantidad = 1, precio: number | null = null) {
    // PRP-030: un plato con opciones abre el selector antes de entrar al carrito.
    const opciones = esRestaurante ? grupos.get(p.id) : undefined;
    if (opciones && opciones.length > 0) {
      setAviso(null);
      setEligiendo({ producto: p, cantidad, precio });
      return;
    }
    const detalle = esRestaurante ? armarDetalle(p.textoDelDia, []) : null;
    ponerEnCarrito(p, cantidad, precio, { precioUnit: p.precio, detalle });
  }

  /** Pone la línea en el carrito. `linea.precioUnit` ya trae los extras de las opciones. */
  function ponerEnCarrito(p: Producto, cantidad: number, precio: number | null, linea: LineaConOpciones) {
    if (disponible(p) < cantidad) {
      setAviso(
        disponible(p) <= 0
          ? `"${p.nombre}" no tiene stock disponible.`
          : `De "${p.nombre}" solo quedan ${disponible(p)}.`
      );
      return;
    }
    setAviso(null);
    const extra = linea.precioUnit - p.precio;
    setCarrito((prev) =>
      agregarAlCarrito(prev, {
        productId: p.id,
        nombre: p.nombre,
        cantidad,
        precioUnit: (precio ?? p.precio) + extra,
        precioLista: linea.precioUnit,
        precioDicho: precio !== null,
        ...(linea.detalle && { detalle: linea.detalle }),
      })
    );
  }

  function cambiarPrecio(clave: string, precio: number) {
    setCarrito((prev) =>
      prev.map((it) => (claveDe(it) === clave ? { ...it, precioUnit: precio, precioDicho: false } : it))
    );
  }

  function cambiarCantidad(clave: string, delta: number) {
    const linea = carrito.find((it) => claveDe(it) === clave);
    if (delta > 0 && linea) {
      const p = productos.find((x) => x.id === linea.productId);
      if (p && p.manejaStock && unidadesEnCarrito(carrito, p.id) + delta > p.stock) {
        setAviso(`De "${p.nombre}" solo quedan ${p.stock}.`);
        return;
      }
    }
    setCarrito((prev) =>
      prev
        .map((it) => (claveDe(it) === clave ? { ...it, cantidad: it.cantidad + delta } : it))
        .filter((it) => it.cantidad > 0)
    );
  }

  function quitar(clave: string) {
    setCarrito((prev) => prev.filter((it) => claveDe(it) !== clave));
  }

  async function alEscanear(codigo: string) {
    const encontrado = await buscarPorCodigoBarras(codigo);
    // El campo se limpia siempre: si no, el siguiente código del lector se pega al anterior.
    setFiltro('');
    if (!encontrado) {
      setAviso(`No hay ningún producto con el código ${codigo}.`);
    } else if (encontrado.esInsumo) {
      setAviso(`"${encontrado.nombre}" es un insumo de cocina: no se vende.`);
    } else if (esRestaurante && !encontrado.disponibleHoy) {
      setAviso(`Hoy no hay "${encontrado.nombre}" (está apagado en la Carta de hoy).`);
    } else {
      agregar(encontrado);
    }
  }

  async function cobrar() {
    if (carrito.length === 0) return;
    if (metodoPago === 'credito' && !clienteId) {
      setAviso('El crédito (fiado) necesita un cliente. Elige uno o cambia el método de pago.');
      return;
    }
    setCobrando(true);
    // La sincronización automática no arranca (o espera) mientras se cobra.
    useCartStore.getState().setCobrando(true);
    try {
      const venta = await registrarVenta({
        vendedorId: vendedor?.id ?? null,
        clienteId: clienteId || null,
        metodoPago,
        metodoPagoId: forma?.id ?? null,
        metodoTipo: forma?.tipo ?? null,
        esCredito: metodoPago === 'credito',
        items: carrito,
      });
      // Guardamos el nombre antes de limpiar el formulario para que salga en el recibo.
      setReciboCliente(clientes.find((c) => c.id === clienteId)?.nombre ?? null);
      setRecibo(venta);
      setReciboForma(forma);
      // El cobro salió bien: cualquier aviso anterior ("necesita un cliente") ya no aplica.
      setAviso(null);
      // Se guarda antes de limpiar para descontar el stock de lo que se acaba de cobrar.
      const vendido = carrito;
      limpiarVenta();
      // Descuenta solo lo vendido en memoria, sin recargar todo el catálogo.
      setProductos((prev) =>
        prev.map((p) => {
          const vendidas = unidadesEnCarrito(vendido, p.id);
          if (vendidas === 0 || !p.manejaStock) return p;
          const stock = Math.max(0, p.stock - vendidas);
          return { ...p, stock, bajoStock: stock <= p.stockMin };
        })
      );
    } catch (e) {
      setAviso(String(e));
    } finally {
      setCobrando(false);
      useCartStore.getState().setCobrando(false);
    }
  }

  return (
    <div className="flex h-full">
      {/* Columna izquierda: buscador + catálogo */}
      <div className="flex flex-1 flex-col overflow-hidden p-6">
        <VozBar productos={vendibles} onAgregar={agregar} onAviso={setAviso} />
        <BarcodeInput value={filtro} onChange={setFiltro} onScan={alEscanear} />

        {aviso && (
          <div className="mt-3 rounded-xl border border-amber-700/50 bg-amber-900/20 px-4 py-2.5 text-sm text-amber-300">
            {aviso}
          </div>
        )}

        <div className="mt-4 grid flex-1 grid-cols-2 content-start gap-3 overflow-auto pr-1 lg:grid-cols-3 xl:grid-cols-4">
          {visibles.length === 0 ? (
            <p className="col-span-full rounded-xl bg-gray-900 px-5 py-8 text-center text-sm text-gray-500">
              {productos.length === 0
                ? 'Aún no hay productos. Créalos en Inventario.'
                : 'Ningún producto coincide con la búsqueda.'}
            </p>
          ) : (
            <>
              {visibles.slice(0, MAX_TARJETAS).map((p) => (
                <ProductoCard key={p.id} producto={p} disponible={disponible(p)} onClick={() => agregar(p)} />
              ))}
              {visibles.length > MAX_TARJETAS && (
                <p className="col-span-full text-center text-xs text-gray-500">
                  Mostrando {MAX_TARJETAS} de {visibles.length}. Sigue escribiendo para encontrar el producto.
                </p>
              )}
            </>
          )}
        </div>
      </div>

      {/* Columna derecha: carrito */}
      <aside className="flex w-96 flex-col border-l border-gray-800 bg-gray-900">
        <div className="flex items-center justify-between border-b border-gray-800 px-5 py-4">
          <h2 className="text-base font-semibold text-white">Venta actual</h2>
          {carrito.length > 0 && (
            <button onClick={() => setCarrito([])} className="text-xs text-gray-400 hover:text-red-400">
              Vaciar
            </button>
          )}
        </div>

        <div className="flex-1 overflow-auto px-5 py-3">
          {carrito.length === 0 ? (
            <p className="py-10 text-center text-sm text-gray-600">
              Escanea o toca un producto para agregarlo.
            </p>
          ) : (
            <div className="flex flex-col gap-2">
              {carrito.map((it) => (
                <CartRow
                  key={claveDe(it)}
                  item={it}
                  foto={fotos.get(it.productId)}
                  onMas={() => cambiarCantidad(claveDe(it), 1)}
                  onMenos={() => cambiarCantidad(claveDe(it), -1)}
                  onQuitar={() => quitar(claveDe(it))}
                  onPrecio={(v) => cambiarPrecio(claveDe(it), v)}
                  onUsarLista={() => cambiarPrecio(claveDe(it), it.precioLista ?? it.precioUnit)}
                />
              ))}
            </div>
          )}
        </div>

        <div className="border-t border-gray-800 px-5 py-4">
          <div className="mb-3">
            <label className="mb-1 block text-xs text-gray-400">Cliente (opcional)</label>
            <div className="flex gap-2">
              <div className="flex-1">
                <CustomerSearch
                  clientes={clientes}
                  clienteId={clienteId}
                  onSelect={setClienteId}
                  onCreado={recargarClientes}
                />
              </div>
              <button
                onClick={() => setGestionarClientes(true)}
                className="rounded-xl bg-gray-800 px-3 text-sm text-gray-300 hover:bg-gray-700"
                title="Gestionar clientes"
              >
                ⚙
              </button>
            </div>
          </div>

          <div className="mb-3 grid grid-cols-3 gap-2">
            {formas.map((f) => (
              <button
                key={f.id}
                onClick={() => setForma(f)}
                title={f.referencia ? `${f.nombre} · ${f.referencia}` : f.nombre}
                className={`rounded-xl px-2 py-2 text-xs font-medium transition-colors ${
                  forma?.id === f.id
                    ? 'bg-green-600 text-ink'
                    : 'bg-gray-800 text-gray-400 hover:text-white'
                }`}
              >
                {f.nombre}
              </button>
            ))}
          </div>

          {/* La llave, en grande, para dictársela al cliente sin buscarla en otro lado */}
          {forma?.referencia && (
            <div className="mb-3 rounded-xl bg-gray-800 px-3 py-2 text-center">
              <p className="text-[11px] text-gray-500">{forma.nombre}</p>
              <p className="font-mono text-lg font-semibold text-green-400">{forma.referencia}</p>
            </div>
          )}

          <div className="mb-3 flex items-center justify-between">
            <span className="text-sm text-gray-400">Total</span>
            <span className="text-2xl font-bold text-white">{formatoCOP(total)}</span>
          </div>

          <button
            onClick={cobrar}
            disabled={carrito.length === 0 || cobrando}
            className="w-full rounded-xl bg-green-600 py-3.5 text-base font-semibold text-ink hover:bg-green-500 disabled:opacity-40"
          >
            {cobrando ? 'Cobrando…' : 'Cobrar'}
          </button>
        </div>
      </aside>

      {recibo && (
        <ReceiptModal
          venta={recibo}
          forma={reciboForma}
          vendedorNombre={vendedor?.nombre ?? 'NegocIA'}
          clienteNombre={reciboCliente}
          onClose={() => setRecibo(null)}
        />
      )}

      {eligiendo && (
        <SelectorOpciones
          plato={eligiendo.producto}
          grupos={grupos.get(eligiendo.producto.id) ?? []}
          cantidadInicial={eligiendo.cantidad}
          onCancelar={() => setEligiendo(null)}
          onConfirmar={(linea, cantidad) => {
            ponerEnCarrito(eligiendo.producto, cantidad, eligiendo.precio, linea);
            setEligiendo(null);
          }}
        />
      )}

      {gestionarClientes && (
        <CustomersManager
          onClose={() => {
            setGestionarClientes(false);
            recargarClientes();
          }}
        />
      )}
    </div>
  );
}
