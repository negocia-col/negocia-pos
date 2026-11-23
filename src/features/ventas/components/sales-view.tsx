import { useEffect, useMemo, useState } from 'react';
import {
  listarProductos,
  buscarPorCodigoBarras,
  type Producto,
} from '@/features/inventario/services/products-repo';
import { listarClientes, type Cliente } from '@/features/clientes/services/customers-repo';
import {
  registrarVenta,
  type ItemCarrito,
  type MetodoPago,
  type VentaRegistrada,
} from '../services/sales-repo';
import { BarcodeInput } from '@/shared/components/barcode-input';
import { formatoCOP } from '@/shared/lib/format';
import { useAuthStore } from '@/features/auth/store/auth-store';
import { useCartStore } from '../store/cart-store';
import { VozBar } from '@/features/voz/voz-bar';
import { ReceiptModal } from './receipt-modal';
import { CustomersManager } from '@/features/clientes/components/customers-manager';
import {
  listarFormasDeCobro,
  type FormaDeCobro,
  type TipoPago,
} from '@/features/negocio/services/payment-methods-repo';

/**
 * El enum viejo que le corresponde a un tipo. El puente y la historia siguen
 * leyendo `metodo_pago`, así que se sigue escribiendo mientras exista.
 */
function metodoLegacy(tipo: TipoPago): MetodoPago {
  if (tipo === 'efectivo') return 'efectivo';
  if (tipo === 'fiado') return 'credito';
  return 'transferencia';  // transferencia y tarjeta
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

  async function recargarFormas() {
    setFormas(await listarFormasDeCobro(true));
  }

  async function recargarProductos() {
    setProductos(await listarProductos());
  }
  async function recargarClientes() {
    setClientes(await listarClientes());
  }
  useEffect(() => {
    recargarProductos();
    recargarClientes();
    recargarFormas();
  }, []);

  const visibles = useMemo(() => {
    const q = filtro.trim().toLowerCase();
    if (!q) return productos;
    return productos.filter(
      (p) =>
        p.nombre.toLowerCase().includes(q) ||
        (p.codigoBarras?.toLowerCase().includes(q) ?? false)
    );
  }, [productos, filtro]);

  const total = useMemo(
    () => carrito.reduce((acc, it) => acc + it.cantidad * it.precioUnit, 0),
    [carrito]
  );

  /** Stock disponible descontando lo que ya está en el carrito. */
  function disponible(p: Producto): number {
    // PRP-030: un plato no se agota (no maneja inventario).
    if (!p.manejaStock) return Infinity;
    const enCarrito = carrito.find((it) => it.productId === p.id)?.cantidad ?? 0;
    return p.stock - enCarrito;
  }

  function agregar(p: Producto, cantidad = 1, precio: number | null = null) {
    if (disponible(p) < cantidad) {
      setAviso(
        disponible(p) <= 0
          ? `"${p.nombre}" no tiene stock disponible.`
          : `De "${p.nombre}" solo quedan ${disponible(p)}.`
      );
      return;
    }
    setAviso(null);
    setCarrito((prev) => {
      const existente = prev.find((it) => it.productId === p.id);
      if (existente) {
        return prev.map((it) =>
          it.productId === p.id
            ? {
                ...it,
                cantidad: it.cantidad + cantidad,
                // Sin precio dicho no se pisa el que ya tenía la línea.
                ...(precio !== null && { precioUnit: precio, precioDicho: true }),
                precioLista: p.precio,
              }
            : it
        );
      }
      return [
        ...prev,
        {
          productId: p.id,
          nombre: p.nombre,
          cantidad,
          precioUnit: precio ?? p.precio,
          precioLista: p.precio,
          precioDicho: precio !== null,
        },
      ];
    });
  }

  function cambiarPrecio(productId: string, precio: number) {
    setCarrito((prev) =>
      prev.map((it) =>
        it.productId === productId ? { ...it, precioUnit: precio, precioDicho: false } : it
      )
    );
  }

  function cambiarCantidad(productId: string, delta: number) {
    if (delta > 0) {
      const p = productos.find((x) => x.id === productId);
      const actual = carrito.find((it) => it.productId === productId)?.cantidad ?? 0;
      if (p && p.manejaStock && actual + delta > p.stock) {
        setAviso(`De "${p.nombre}" solo quedan ${p.stock}.`);
        return;
      }
    }
    setCarrito((prev) =>
      prev
        .map((it) => (it.productId === productId ? { ...it, cantidad: it.cantidad + delta } : it))
        .filter((it) => it.cantidad > 0)
    );
  }

  function quitar(productId: string) {
    setCarrito((prev) => prev.filter((it) => it.productId !== productId));
  }

  async function alEscanear(codigo: string) {
    const encontrado = await buscarPorCodigoBarras(codigo);
    if (encontrado) {
      agregar(encontrado);
      setFiltro('');
    } else {
      setAviso(`No hay ningún producto con el código ${codigo}.`);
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
          const item = vendido.find((it) => it.productId === p.id);
          if (!item || !p.manejaStock) return p;
          const stock = Math.max(0, p.stock - item.cantidad);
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
        <VozBar productos={productos} onAgregar={agregar} onAviso={setAviso} />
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
                  key={it.productId}
                  item={it}
                  onMas={() => cambiarCantidad(it.productId, 1)}
                  onMenos={() => cambiarCantidad(it.productId, -1)}
                  onQuitar={() => quitar(it.productId)}
                  onPrecio={(v) => cambiarPrecio(it.productId, v)}
                  onUsarLista={() => cambiarPrecio(it.productId, it.precioLista ?? it.precioUnit)}
                />
              ))}
            </div>
          )}
        </div>

        <div className="border-t border-gray-800 px-5 py-4">
          <div className="mb-3">
            <label className="mb-1 block text-xs text-gray-400">Cliente (opcional)</label>
            <div className="flex gap-2">
              <select
                value={clienteId}
                onChange={(e) => setClienteId(e.target.value)}
                className="flex-1 rounded-xl bg-gray-800 px-3 py-2 text-sm text-white outline-none focus:ring-2 focus:ring-green-500"
              >
                <option value="">Sin cliente</option>
                {clientes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nombre}
                  </option>
                ))}
              </select>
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

function ProductoCard({
  producto,
  disponible,
  onClick,
}: {
  producto: Producto;
  disponible: number;
  onClick: () => void;
}) {
  const agotado = disponible <= 0;
  return (
    <button
      onClick={onClick}
      disabled={agotado}
      className={`flex flex-col rounded-xl border border-gray-800 p-3 text-left transition-colors ${
        agotado ? 'cursor-not-allowed opacity-40' : 'bg-gray-950 hover:border-green-600 hover:bg-gray-900'
      }`}
    >
      <p className="line-clamp-2 text-sm font-medium text-white">{producto.nombre}</p>
      <p className="mt-1 text-base font-semibold text-green-400">{formatoCOP(producto.precio)}</p>
      <p className={`mt-0.5 text-xs ${producto.bajoStock ? 'text-amber-400' : 'text-gray-500'}`}>
        {!producto.manejaStock ? '\u00a0' : agotado ? 'Sin stock' : `Stock: ${disponible}`}
      </p>
    </button>
  );
}

function CartRow({
  item,
  onMas,
  onMenos,
  onQuitar,
  onPrecio,
  onUsarLista,
}: {
  item: ItemCarrito;
  onMas: () => void;
  onMenos: () => void;
  onQuitar: () => void;
  onPrecio: (precio: number) => void;
  onUsarLista: () => void;
}) {
  return (
    <div className="rounded-xl bg-gray-800/60 px-3 py-2.5">
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm font-medium text-white">{item.nombre}</p>
        <button onClick={onQuitar} className="text-xs text-gray-500 hover:text-red-400">
          ✕
        </button>
      </div>
      {item.precioDicho && item.precioLista !== undefined && item.precioLista !== item.precioUnit && (
        <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-amber-700/50 bg-amber-900/20 px-2 py-1.5 text-xs text-amber-300">
          <span>
            Dijiste {formatoCOP(item.precioUnit)}, en inventario está a {formatoCOP(item.precioLista)}
          </span>
          <button
            onClick={onUsarLista}
            className="shrink-0 rounded-md bg-amber-700/40 px-2 py-1 font-medium hover:bg-amber-700/60"
          >
            Usar {formatoCOP(item.precioLista)}
          </button>
        </div>
      )}
      <div className="mt-2 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <button
            onClick={onMenos}
            className="h-7 w-7 rounded-xl bg-gray-700 text-white hover:bg-gray-600"
          >
            −
          </button>
          <span className="w-6 text-center text-sm text-white">{item.cantidad}</span>
          <button
            onClick={onMas}
            className="h-7 w-7 rounded-xl bg-gray-700 text-white hover:bg-gray-600"
          >
            +
          </button>
        </div>
        <div className="flex items-center gap-2">
          <input
            type="number"
            min={0}
            value={item.precioUnit}
            onChange={(e) => onPrecio(Math.max(0, Number(e.target.value) || 0))}
            title="Precio por unidad"
            className="w-20 rounded-lg bg-gray-700 px-2 py-1 text-right text-xs text-white outline-none focus:ring-2 focus:ring-green-500"
          />
          <span className="w-20 text-right text-sm font-semibold text-white">
            {formatoCOP(item.cantidad * item.precioUnit)}
          </span>
        </div>
      </div>
    </div>
  );
}
