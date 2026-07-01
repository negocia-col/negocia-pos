/** @type {import('tailwindcss').Config} */
// Paleta y tipografía oficiales de NegocIA (guía de identidad visual v1.0).
// Se redefine la escala que ya usa la app (gris/verde/rojo/ámbar/azul) para
// apuntar a los tokens de marca: así toda la app adopta la identidad sin
// tener que reescribir clase por clase en cada pantalla.
module.exports = {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Inter Variable"', 'Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
      },
      colors: {
        // Tokens semánticos de marca (para logo, login y usos directos).
        brand: { DEFAULT: '#84A66B', dark: '#6B8F4E', soft: '#A8C68B' },
        ivory: '#EDE5D4',
        ink: '#FAFAF8',

        // Escala "gray" remapeada a los grises CÁLIDOS de NegocIA.
        gray: {
          100: '#F4F1EA',
          200: '#EDE5D4', // marfil — texto/encabezado claro
          300: '#C8C8C2', // texto de cuerpo claro
          400: '#A8A8A2', // texto secundario
          500: '#6B6B68', // muted (texto tenue)
          600: '#4A4A47', // gris medio (puntos de PIN, íconos)
          700: '#2E2E2B', // bordes y divisores / botón secundario
          800: '#242422', // superficie 2 (inputs, pills, chips)
          900: '#1A1A18', // superficie 1 (cards, mockup)
          950: '#0F0F0E', // fondo base
        },

        // Verde aguacate de marca (acento + botones).
        green: {
          300: '#A8C68B', // greenSoft (highlight)
          400: '#84A66B', // green (acento principal)
          500: '#7A9D60', // hover/focus
          600: '#6B8F4E', // greenDark (botón primario)
          700: '#58783F',
          900: '#283A1C', // fondo verde oscuro (badges)
        },

        // Rojo de gastos/errores.
        red: {
          400: '#E05C5C',
          500: '#D94F4F',
          900: '#3A2020',
        },

        // Ámbar de "por cobrar"/advertencias.
        amber: {
          300: '#E8BC78',
          400: '#E0A857',
          500: '#D89F4C',
          600: '#C98A3D',
          700: '#A8722F',
          900: '#3A2D18',
        },
        yellow: {
          400: '#E0A857',
        },

        // Azul de transferencias/info.
        blue: { 400: '#5B8DEF', 500: '#5B8DEF' },
        sky: { 400: '#5B8DEF', 900: '#1E2A40' },
      },
    },
  },
  plugins: [],
};
