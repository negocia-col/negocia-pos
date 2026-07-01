/**
 * Logo "Ni" de NegocIA — una "N" cuya pata derecha se corta y remata en un punto
 * (la "i"). Proporciones y grosor fijos por la guía de identidad (viewBox 100×95,
 * stroke-width 13, lineCap round). No rotar ni alterar el grosor.
 */
export function Logo({
  size = 32,
  color = '#84A66B',
  dotColor,
  className,
}: {
  /** Alto en px; el ancho se calcula con la proporción oficial. */
  size?: number;
  /** Color del trazo. Por defecto verde de marca. */
  color?: string;
  /** Color del punto (la "i"). Por defecto igual al trazo. */
  dotColor?: string;
  className?: string;
}) {
  const width = Math.round((size * 100) / 95);
  const punto = dotColor ?? color;
  return (
    <svg
      width={width}
      height={size}
      viewBox="0 0 100 95"
      fill="none"
      className={className}
      aria-label="NegocIA"
    >
      <line x1="8" y1="88" x2="8" y2="10" stroke={color} strokeWidth="13" strokeLinecap="round" />
      <line x1="8" y1="10" x2="62" y2="88" stroke={color} strokeWidth="13" strokeLinecap="round" />
      <line x1="62" y1="88" x2="62" y2="30" stroke={color} strokeWidth="13" strokeLinecap="round" />
      <circle cx="62" cy="10" r="9" fill={punto} />
    </svg>
  );
}
