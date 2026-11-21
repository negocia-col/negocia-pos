import { useEffect, useState } from 'react';

/** La hora actual, refrescada cada `cada` ms (para textos tipo "hace 3 min"). */
export function useAhora(cada: number = 30_000): number {
  const [ahora, setAhora] = useState(() => Date.now());
  useEffect(() => {
    const iv = setInterval(() => setAhora(Date.now()), cada);
    return () => clearInterval(iv);
  }, [cada]);
  return ahora;
}
