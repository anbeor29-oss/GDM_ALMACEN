/**
 * GdmLogo — la marca de GDM NEXO, dibujada en vectorial y PLANA.
 *
 * QUÉ ERA ANTES
 * Un PNG de 256×256 (`gdm-logo.png`): el emblema plateado con cromado, bisel y
 * sombra, recortado en círculo con `rounded-full`. A 40 px el cromado se
 * convertía en manchas grises y el medallón azul se comía el trazo; a 24 px no
 * se distinguía nada. Pesaba 20 KB y había que servir el mismo mapa de bits a
 * todos los tamaños.
 *
 * QUÉ ES AHORA
 * El MISMO trazo —arco apuntado hueco, los dos tableros interiores y el galón
 * de abajo—, medido sobre el arte original y redibujado con rectas. Un solo
 * color, sin medallón: el que lo usa manda el color y el mismo dibujo sirve en
 * azul sobre blanco y en blanco sobre azul. Pesa ~400 bytes y se ve nítido a
 * cualquier tamaño.
 *
 * POR QUÉ HAY DOS DIBUJOS Y NO UNO
 * Los huecos del trazo fiel miden 6.5 % del ancho. A 24 px de alto la marca
 * mide 17 px de ancho, así que esos huecos caen por debajo de un píxel y el
 * dibujo se vuelve una mancha — se probó, y se ve. El segundo dibujo es la
 * MISMA silueta con los huecos abiertos (y la banda más gruesa para
 * compensar): a simple vista es el mismo logo, pero sobrevive a 24 y a 16 px.
 * El corte está en 32 px, que es donde el trazo fiel deja de leerse.
 *
 * Lo mismo vale para el favicon: `public/gdm-logo.svg` lleva el dibujo
 * compacto, porque un favicon nunca se ve grande.
 */

/** Trazo FIEL al arte original. Se usa de 32 px para arriba. */
const FIEL = (
  <>
    <path d="M500 0 1000 333 1000 1076 805 946 805 427 500 224 195 427 195 946 0 1076 0 333Z" />
    <path d="M544 331 740 462 740 894 544 763Z" />
    <path d="M456 331 456 763 260 894 260 462Z" />
    <path d="M500 824 1000 1157 1000 1384 500 1051 0 1384 0 1157Z" />
  </>
);

/** Misma silueta con los huecos abiertos. Se usa por debajo de 32 px. */
const COMPACTA = (
  <>
    <path d="M500 0 1000 333 1000 1057 820 937 820 483 500 270 180 483 180 937 0 1057 0 333Z" />
    <path d="M565 413 710 510 710 864 565 767Z" />
    <path d="M435 413 435 767 290 864 290 510Z" />
    <path d="M500 824 1000 1157 1000 1384 500 1051 0 1384 0 1157Z" />
  </>
);

/** Azul de la marca, tomado del arte original. */
export const AZUL_GDM = '#002152';

/** Proporción del dibujo: 1000 de ancho por 1384 de alto. */
const RAZON = 1000 / 1384;

export function GdmLogo({
  size = 40,
  color = AZUL_GDM,
  className = '',
}: {
  /** ALTO en píxeles. El ancho sale solo: la marca es más alta que ancha. */
  size?: number;
  /** Color del trazo. `currentColor` lo hereda del texto de alrededor. */
  color?: string;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 1000 1384"
      height={size}
      width={Math.round(size * RAZON)}
      fill={color}
      role="img"
      aria-label="GDM NEXO"
      focusable="false"
      className={`select-none shrink-0 ${className}`}
    >
      {size < 32 ? COMPACTA : FIEL}
    </svg>
  );
}

export default GdmLogo;
