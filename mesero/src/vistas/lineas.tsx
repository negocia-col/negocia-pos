// Los platos de la cuenta. Lo que aún no se envió se cambia libre (cantidad,
// nota, quitar); lo enviado ya está en cocina y solo la caja lo puede anular.
import { useState } from 'preact/hooks';
import { formatoCOP } from '@/shared/lib/format';
import { partesDetalle } from '@/features/restaurante/lib/comanda';
import { MAX_CANTIDAD, MAX_NOTA } from '@/features/restaurante/lib/mesas';
import type { ItemCuenta } from '../lib/cuenta';

export interface Acciones {
  cantidad: (it: ItemCuenta, n: number) => void;
  nota: (it: ItemCuenta) => void;
  quitar: (it: ItemCuenta) => void;
}

const ETIQUETA = { borrador: 'Sin enviar', enviado: 'En cocina', anulado: 'Anulado' } as const;

function Linea({ it, acciones, ocupado }: { it: ItemCuenta; acciones: Acciones; ocupado: boolean }) {
  const borrador = it.estado === 'borrador';
  return (
    <li class={`linea ${it.estado}`}>
      <div class="linea-cab">
        <strong>
          {it.cantidad} × {it.nombre}
        </strong>
        <span>{formatoCOP(it.cantidad * it.precioUnit)}</span>
      </div>
      {partesDetalle(it.detalle).map((d) => (
        <span class="detalle">{d}</span>
      ))}
      {it.nota && <span class="nota">Nota: {it.nota}</span>}
      <span class={`etiqueta ${it.estado}`}>{ETIQUETA[it.estado]}</span>
      {borrador && (
        <div class="linea-acciones">
          <button class="toque" disabled={ocupado || it.cantidad <= 1} onClick={() => acciones.cantidad(it, it.cantidad - 1)}>−</button>
          <span class="cant">{it.cantidad}</span>
          <button class="toque" disabled={ocupado || it.cantidad >= MAX_CANTIDAD} onClick={() => acciones.cantidad(it, it.cantidad + 1)}>+</button>
          <button class="toque ancho" disabled={ocupado} onClick={() => acciones.nota(it)}>Nota</button>
          <button class="toque peligro" disabled={ocupado} onClick={() => acciones.quitar(it)}>Quitar</button>
        </div>
      )}
    </li>
  );
}

export function Lineas({ items, acciones, ocupado }: { items: ItemCuenta[]; acciones: Acciones; ocupado: boolean }) {
  if (items.length === 0) return <p class="aviso">Mesa libre: agrega el primer plato para abrir la cuenta.</p>;
  return (
    <ul class="lineas">
      {items.map((it) => (
        <Linea key={it.id} it={it} acciones={acciones} ocupado={ocupado} />
      ))}
    </ul>
  );
}

/** Hoja para escribir la nota de un plato ("sin cebolla"). */
export function EditarNota(props: { inicial: string; titulo: string; onGuardar: (n: string) => void; onCerrar: () => void }) {
  const [nota, setNota] = useState(props.inicial);
  return (
    <div class="fondo" onClick={props.onCerrar}>
      <div class="hoja" onClick={(e) => e.stopPropagation()}>
        <h2>{props.titulo}</h2>
        <textarea
          value={nota}
          maxLength={MAX_NOTA}
          rows={3}
          placeholder="Ej: sin cebolla, término medio"
          onInput={(e) => setNota((e.target as HTMLTextAreaElement).value)}
        />
        <div class="fila">
          <button class="boton" onClick={props.onCerrar}>Cancelar</button>
          <button class="boton principal" onClick={() => props.onGuardar(nota)}>Guardar nota</button>
        </div>
      </div>
    </div>
  );
}
