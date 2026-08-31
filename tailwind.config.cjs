/** @type {import('tailwindcss').Config} */
// Paleta y tipografía oficiales de NegocIA (guía de identidad visual v1.0).
// La escala que ya usa la app (gris/verde/rojo/ámbar/azul) apunta a variables
// CSS definidas en index.css: el tema oscuro vive en :root y el claro en
// html.light, así una sola clase en <html> cambia toda la app sin tocar
// pantalla por pantalla. El formato rgb(var() / <alpha-value>) conserva las
// opacidades tipo bg-gray-800/60.
module.exports = {
  // Igual que negocia-web: el tema se marca con la clase .dark en el <html>.
  darkMode: 'class',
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
        // ink NO cambia con el tema: texto sobre botones de color
        // (verde/rojo/ámbar), que debe seguir claro en ambos modos.
        ink: '#FAFAF8',

        // Blanco semántico: texto fuerte. En claro se vuelve tinta oscura.
        white: 'rgb(var(--blanco) / <alpha-value>)',

        // Escala "gray" remapeada a los grises CÁLIDOS de NegocIA.
        gray: {
          100: 'rgb(var(--g100) / <alpha-value>)',
          200: 'rgb(var(--g200) / <alpha-value>)', // texto/encabezado
          300: 'rgb(var(--g300) / <alpha-value>)', // texto de cuerpo
          400: 'rgb(var(--g400) / <alpha-value>)', // texto secundario
          500: 'rgb(var(--g500) / <alpha-value>)', // muted (texto tenue)
          600: 'rgb(var(--g600) / <alpha-value>)', // gris medio (puntos de PIN, íconos)
          700: 'rgb(var(--g700) / <alpha-value>)', // bordes y divisores / botón secundario
          800: 'rgb(var(--g800) / <alpha-value>)', // superficie 2 (inputs, pills, chips)
          900: 'rgb(var(--g900) / <alpha-value>)', // superficie 1 (cards)
          950: 'rgb(var(--g950) / <alpha-value>)', // fondo base
        },

        // Verde aguacate de marca (acento + botones).
        green: {
          300: 'rgb(var(--verde300) / <alpha-value>)', // highlight
          400: 'rgb(var(--verde400) / <alpha-value>)', // acento principal
          500: 'rgb(var(--verde500) / <alpha-value>)', // hover/focus
          600: 'rgb(var(--verde600) / <alpha-value>)', // botón primario
          700: 'rgb(var(--verde700) / <alpha-value>)',
          900: 'rgb(var(--verde900) / <alpha-value>)', // fondo de badges
        },

        // Rojo de gastos/errores.
        red: {
          400: 'rgb(var(--rojo400) / <alpha-value>)',
          500: 'rgb(var(--rojo500) / <alpha-value>)',
          900: 'rgb(var(--rojo900) / <alpha-value>)',
        },

        // Ámbar de "por cobrar"/advertencias.
        amber: {
          300: 'rgb(var(--ambar300) / <alpha-value>)',
          400: 'rgb(var(--ambar400) / <alpha-value>)',
          500: 'rgb(var(--ambar500) / <alpha-value>)',
          600: 'rgb(var(--ambar600) / <alpha-value>)',
          700: 'rgb(var(--ambar700) / <alpha-value>)',
          900: 'rgb(var(--ambar900) / <alpha-value>)',
        },
        yellow: {
          400: 'rgb(var(--ambar400) / <alpha-value>)',
        },

        // Azul de transferencias/info.
        blue: {
          400: 'rgb(var(--azul400) / <alpha-value>)',
          500: 'rgb(var(--azul500) / <alpha-value>)',
        },
        sky: {
          400: 'rgb(var(--azul400) / <alpha-value>)',
          900: 'rgb(var(--azul900) / <alpha-value>)',
        },
      },
    },
  },
  plugins: [],
};
