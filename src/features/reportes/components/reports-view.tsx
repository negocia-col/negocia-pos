import { Printer } from 'lucide-react';
import { useEffect, useState } from 'react';
import { generarReporte, type Periodo, type Reporte } from '../services/reports-repo';
import { EncabezadoRecibo, useEstadoRecibo } from '@/features/negocio/components/recibo-impreso';
import { formatoCOP, fechaHora } from '@/shared/lib/format';

const PERIODOS: { id: Periodo; label: string }[] = [
  { id: 'hoy', label: 'Hoy' },
  { id: 'semana', label: 'Semana' },
  { id: 'mes', label: 'Mes' },
  { id: 'todo', label: 'Todo' },
];

const PERIODO_TITULO: Record<Periodo, string> = {
  hoy: 'Hoy',
  semana: 'Últimos 7 días',
  mes: 'Este mes',
  todo: 'Histórico',
};

export function ReportsView() {
  const [periodo, setPeriodo] = useState<Periodo>('hoy');
  const [reporte, setReporte] = useState<Reporte | null>(null);

  /** Las formas de cobro de un tipo, ordenadas por lo que entró en cada una. */
  const desglose = (tipo: string) =>
    (reporte?.ventas.porMetodo ?? []).filter((m) => m.tipo === tipo);

  /**
   * Cuándo vale la pena desglosar un tipo.
   *
   * Con varias formas, siempre. Con una sola, solo si tiene nombre propio: si
   * el dueño cobró todo por "Nequi Yojhan" hay que decirlo, aunque sea la única
   * forma de transferencia — repetir "Transferencia" debajo de "Transferencia"
   * es lo único que no aporta.
   */
  const vale = (tipo: string, etiqueta: string) => {
    const ms = desglose(tipo);
    return ms.length > 1 || (ms.length === 1 && ms[0].nombre !== etiqueta);
  };
  const [cargando, setCargando] = useState(true);
  // Mismo encabezado y logo que el recibo (PRP-029 f6).
  const formato = useEstadoRecibo()?.formato;

  useEffect(() => {
    let vivo = true;
    setCargando(true);
    generarReporte(periodo).then((r) => {
      if (vivo) {
        setReporte(r);
        setCargando(false);
      }
    });
    return () => {
      vivo = false;
    };
  }, [periodo]);

  return (
    <div className="mx-auto max-w-3xl p-6">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold text-white">Reportes</h2>
          <p className="text-sm text-gray-500">Resumen del negocio por periodo. Imprime o guarda en PDF.</p>
        </div>
        <button
          onClick={() => window.print()}
          disabled={!reporte}
          className="rounded-xl bg-gray-800 px-4 py-2 text-sm text-gray-200 hover:bg-gray-700 disabled:opacity-40"
        >
          <Printer size={15} /> Guardar PDF / Imprimir
        </button>
      </div>

      {/* Filtro de periodo (no se imprime) */}
      <div className="mb-5 flex flex-wrap gap-2">
        {PERIODOS.map((p) => (
          <button
            key={p.id}
            onClick={() => setPeriodo(p.id)}
            className={`rounded-xl px-4 py-1.5 text-sm font-medium transition-colors ${
              periodo === p.id ? 'bg-green-600 text-ink' : 'bg-gray-800 text-gray-400 hover:text-white'
            }`}
          >
            {p.label}
          </button>
        ))}
      </div>

      {cargando || !reporte ? (
        <p className="py-10 text-center text-sm text-gray-500">Cargando…</p>
      ) : (
        /* Documento imprimible: colores fijos (neutral), no cambian con el tema claro/oscuro. */
        <div id="reporte" className="mx-auto rounded-xl bg-[#fff] px-8 py-7 text-black">
          <div className="text-center">
            {formato ? (
              <EncabezadoRecibo formato={formato} />
            ) : (
              <p className="text-lg font-bold uppercase">NegocIA POS</p>
            )}
            <p className="text-sm text-neutral-600">Reporte · {PERIODO_TITULO[periodo]}</p>
            <p className="mt-0.5 text-xs text-neutral-500">Generado: {fechaHora(reporte.hasta)}</p>
          </div>

          <Seccion titulo="Mercancía despachada" />
          <Fila
            label="Total despachado"
            valor={formatoCOP(reporte.ventas.total)}
            sufijo={`${reporte.ventas.numVentas} venta(s)`}
          />
          <Fila label="Efectivo" valor={formatoCOP(reporte.ventas.efectivo)} />
          {/* Dentro de efectivo casi nunca hay más de una forma, pero dentro de
              transferencia sí: cada Nequi y cada cuenta se cuadra por separado. */}
          {vale('efectivo', 'Efectivo') && <Desglose formas={desglose('efectivo')} />}

          <Fila label="Transferencia" valor={formatoCOP(reporte.ventas.transferencia)} />
          {vale('transferencia', 'Transferencia') && <Desglose formas={desglose('transferencia')} />}

          {reporte.ventas.tarjeta > 0 && (
            <>
              <Fila label="Tarjeta" valor={formatoCOP(reporte.ventas.tarjeta)} />
              {vale('tarjeta', 'Tarjeta') && <Desglose formas={desglose('tarjeta')} />}
            </>
          )}

          <Fila
            label="Fiado"
            valor={formatoCOP(reporte.ventas.credito)}
            sufijo={reporte.ventas.credito > 0 ? 'pendiente de cobro' : undefined}
          />
          {vale('fiado', 'Fiado') && <Desglose formas={desglose('fiado')} />}
          {/* PRP-033: el valor del domicilio de un fijo ya está en el total; el de externos no. */}
          {reporte.ventas.domicilios.cantidad > 0 && (
            <Fila
              label="Domicilios (valor del negocio)"
              valor={formatoCOP(reporte.ventas.domicilios.delNegocio)}
              sufijo={`${reporte.ventas.domicilios.cantidad} domicilio(s) · externos ${formatoCOP(reporte.ventas.domicilios.deDomiciliarios)} aparte`}
            />
          )}

          <Seccion titulo="Ingresos (lo que entró a la caja)" />
          <Fila label="Ventas de contado" valor={formatoCOP(reporte.ingresos.contado)} />
          <Fila label="Abonos de fiados" valor={formatoCOP(reporte.ingresos.abonos)} />
          {reporte.devoluciones.numDevoluciones > 0 && (
            <Fila
              label="Devoluciones"
              valor={`− ${formatoCOP(reporte.devoluciones.monto)}`}
              sufijo={`${reporte.devoluciones.numDevoluciones} devolución(es)`}
            />
          )}
          <Fila label="Total que entró" valor={formatoCOP(reporte.ingresos.total)} fuerte />
          {/* PRP-032 (0029): transferencias que no han llegado: despachadas, no cobradas. */}
          {reporte.ingresos.porConfirmar.cantidad > 0 && (
            <Fila
              label="Pendiente de confirmar"
              valor={formatoCOP(reporte.ingresos.porConfirmar.monto)}
              sufijo={`${reporte.ingresos.porConfirmar.cantidad} venta(s) esperando transferencia · no suman`}
            />
          )}

          <Seccion titulo="Resultado" />
          <Fila
            label="Ganancia realizada"
            valor={formatoCOP(reporte.gananciaBruta)}
            sufijo="solo de lo cobrado"
          />
          <Fila label="Gastos" valor={`− ${formatoCOP(reporte.gastos.total)}`} />
          <Fila label="Utilidad neta" valor={formatoCOP(reporte.utilidadNeta)} fuerte />

          {reporte.gastos.porCategoria.length > 0 && (
            <>
              <Seccion titulo="Gastos por categoría" />
              {reporte.gastos.porCategoria.map((c) => (
                <Fila key={c.categoria} label={c.categoria} valor={formatoCOP(c.monto)} />
              ))}
            </>
          )}

          <Seccion titulo="Inventario (foto actual)" />
          <Fila label="Valor a costo" valor={formatoCOP(reporte.inventario.valorCosto)} />
          <Fila label="Valor a precio de venta" valor={formatoCOP(reporte.inventario.valorVenta)} />
          <Fila label="Productos activos" valor={String(reporte.inventario.numProductos)} />
          <Fila label="Productos en bajo stock" valor={String(reporte.inventario.bajoStock)} />

          <Seccion titulo="Por cobrar (foto actual)" />
          <Fila
            label="Fiado pendiente"
            valor={formatoCOP(reporte.creditos.porCobrar)}
            fuerte
            sufijo={`${reporte.creditos.numDeudores} cliente(s)`}
          />
        </div>
      )}
    </div>
  );
}

function Seccion({ titulo }: { titulo: string }) {
  return (
    <div className="mb-1 mt-5 border-b border-neutral-300 pb-1">
      <h3 className="text-xs font-bold uppercase tracking-wide text-neutral-500">{titulo}</h3>
    </div>
  );
}

/** Las formas de cobro de un tipo, indentadas bajo su total. */
function Desglose({ formas }: { formas: { nombre: string; total: number; numVentas: number }[] }) {
  return (
    <div className="mb-1 pl-4">
      {formas.map((m) => (
        <div key={m.nombre} className="flex items-baseline justify-between py-0.5 text-xs text-neutral-500">
          <span className="truncate">{m.nombre}</span>
          <span className="shrink-0 pl-3 tabular-nums">
            {formatoCOP(m.total)}
            <span className="ml-2 text-neutral-400">{m.numVentas}</span>
          </span>
        </div>
      ))}
    </div>
  );
}

function Fila({
  label,
  valor,
  fuerte,
  sufijo,
}: {
  label: string;
  valor: string;
  fuerte?: boolean;
  sufijo?: string;
}) {
  return (
    <div className="flex items-baseline justify-between py-1 text-sm">
      <span className={fuerte ? 'font-semibold text-black' : 'text-neutral-700'}>{label}</span>
      <span className="text-right">
        <span className={fuerte ? 'text-base font-bold text-black' : 'text-black'}>{valor}</span>
        {sufijo && <span className="ml-2 text-xs text-neutral-500">{sufijo}</span>}
      </span>
    </div>
  );
}
