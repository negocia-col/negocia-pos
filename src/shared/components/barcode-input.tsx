import { Search } from 'lucide-react';
import { useEffect, useRef } from 'react';

interface BarcodeInputProps {
  value: string;
  onChange: (valor: string) => void;
  /** Se dispara con Enter (el lector USB lo envía al final del código). */
  onScan: (codigo: string) => void;
  placeholder?: string;
  /** Mantiene el foco para que el lector siempre escriba aquí. */
  autoFocus?: boolean;
}

/**
 * Campo de búsqueda compatible con lector de código de barras USB.
 * El lector actúa como teclado: escribe el código y pulsa Enter.
 * Capturamos Enter y evitamos el submit accidental de cualquier formulario.
 */
export function BarcodeInput({
  value,
  onChange,
  onScan,
  placeholder = 'Escanear o buscar por nombre / código…',
  autoFocus = true,
}: BarcodeInputProps) {
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, [autoFocus]);

  return (
    <div className="relative">
      <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-lg">
        <Search size={15} />
      </span>
      <input
        ref={ref}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            const codigo = value.trim();
            if (codigo) onScan(codigo);
          }
        }}
        placeholder={placeholder}
        className="w-full rounded-xl bg-gray-800 py-3 pl-12 pr-4 text-white outline-none placeholder:text-gray-500 focus:ring-2 focus:ring-green-500"
      />
    </div>
  );
}
