# PLAN — NegocIA POS (Programa contable de escritorio, 100% offline)

> **Estado**: PENDIENTE — listo para arrancar implementación
> **Fecha**: 2026-06-18
> **Carpeta del proyecto**: `/Users/user/workspace/negocia-pos/` (vacía, por andamiar)
> **Dueño**: Yojhan Castro
> **Cómo retomar en otra sesión**: abrir Claude Code en `/Users/user/workspace/negocia-pos`
> y leer este archivo. Tener a mano el repo web `negocia` (`/Users/user/workspace/negocia`)
> como referencia de UI y lógica de negocio.

---

## Qué es esto (en una frase)

Un **programa contable de escritorio** que el tendero **instala desde una USB** y usa
**sin internet** para llevar su negocio: vender, registrar gastos, controlar inventario,
fiar y sacar reportes. Opcionalmente puede **subir** sus datos a la nube de NegocIA.

**No es** la web envuelta en una ventana (eso fue el experimento Electron en `negocia-desktop`).
Es un producto nativo, autónomo, con su propia base de datos local.

## Por qué (valor de negocio)

- En los locales colombianos el internet falla y los computadores son modestos → un programa
  liviano que funciona offline es un argumento de venta directo.
- Se vende e instala sin depender de conexión (USB) → llega a tiendas sin buen internet.
- Es un **segundo producto de la fábrica**: mismo conocimiento (React/TS), nuevo mercado.

---

## Decisiones de arquitectura (ya tomadas)

| Decisión | Elección | Por qué |
|----------|----------|---------|
| Framework de escritorio | **Tauri 2** | Instalador ~10 MB (Electron ~150 MB), liviano en PCs baratos, Win + Mac con un solo código. Webview nativo. |
| Frontend | **React + TypeScript + Tailwind + Vite** | Lo que la fábrica domina. Se reciclan diseño y componentes de la web. SIN Next.js (no hay servidor). |
| Base de datos | **SQLite local** vía `tauri-plugin-sql` + **Drizzle ORM** | Archivo local en el disco del cliente. Cero internet, cero Supabase en el núcleo. |
| Estado | **Zustand** | Consistente con la fábrica. |
| Validación | **Zod** | Igual que la fábrica. |
| Backend | **NINGUNO** | Todo corre local. La nube es opcional y solo de subida. |
| Plataforma prioritaria | **Windows** primero, Mac después | El mercado objetivo usa Windows. |

### Reuso de la web (`negocia`)
- **SÍ se recicla:** componentes de UI (React + Tailwind), lógica de cálculo (totales, descuentos,
  saldos de crédito), diseño general, generación de PDF/impresión de reportes.
- **NO se recicla:** la capa de datos. La web usa Supabase + Server Actions; aquí se reemplaza
  por **servicios locales que hablan con SQLite**. Diseñar una capa `data/` de repositorios
  (`productsRepo`, `salesRepo`, etc.) para que la UI no sepa de dónde salen los datos.

---

## Alcance del MVP (confirmado por Yojhan)

### Núcleo
- **Inventario** — productos, categorías, costo/precio, stock, alerta de stock mínimo.
- **Ventas** — carrito, métodos de pago, descuento automático de stock, ticket/recibo.
- **Gastos** — registro de egresos por categoría.
- **Reportes** — ventas, gastos e inventario; con PDF e impresión local.

### Adheridos (alto valor, baja complejidad)
- **Proveedores** — a quién se le compra; alimenta el inventario.
- **Clientes** — base de datos de compradores.
- **Créditos / Fiado** ⭐ — vender a crédito, registrar abonos, ver saldos y quién debe.
- **Vendedores con PIN** — cada vendedor entra con su PIN; cada venta queda con su nombre.
  Bloqueo de pantalla con PIN.
- **Código de barras** — soporte para lector USB (se comporta como teclado, sin config especial).

### Opcionales incluidos en el MVP
- **Devoluciones** — devolver una venta y reajustar stock.
- **Mermas** — producto dañado/vencido que baja del inventario.
- **Cotizaciones** — generar cotización con PDF.

### Módulo opcional (post-MVP cercano)
- **Respaldo a la nube** — botón "Subir a NegocIA online" que empuja los datos locales a Supabase
  **en una sola dirección** (PC → nube). Cada instalación sube a la cuenta del dueño; la web
  consolida varias tiendas en su perfil (un dueño con el programa en 2+ locales ve todas online).
  **No** hay sincronización de vuelta (nube → PC). Solo subir.

### Explícitamente FUERA
IA / chat / voz / buscador inteligente · tienda online · verticales de nicho (panadería,
electrónica, reparaciones, recetas, producción) · variantes de producto (talla/color) ·
notificaciones push · onboarding cloud · multi-empresa.

---

## Modelo de datos (SQLite — borrador)

Uno por instalación = un negocio. Tablas principales:

- **business** — datos del negocio (nombre, NIT, dirección, logo, config de recibo).
- **users** — vendedores: `id, nombre, pin_hash, rol ('admin'|'vendedor'), activo`.
- **categories** — `id, nombre`.
- **suppliers** — `id, nombre, telefono, contacto, notas`.
- **products** — `id, codigo_barras, nombre, categoria_id, proveedor_id, costo, precio, stock, stock_min`.
- **customers** — `id, nombre, telefono, direccion, notas`.
- **sales** — `id, fecha, vendedor_id, cliente_id?, total, metodo_pago, es_credito`.
- **sale_items** — `id, sale_id, product_id, cantidad, precio_unit, subtotal`.
- **expenses** — `id, fecha, categoria, monto, descripcion, vendedor_id`.
- **credits** — `id, cliente_id, sale_id?, monto_total, saldo, estado`.
- **credit_payments** — `id, credit_id, fecha, monto, vendedor_id`.
- **returns** — `id, sale_id, product_id, cantidad, fecha, motivo`.
- **wastage** — `id, product_id, cantidad, motivo, fecha, vendedor_id`.
- **quotes** — `id, cliente, items(json), total, fecha, vigencia`.
- **sync_outbox** — cola de registros pendientes de subir a la nube (para el módulo de respaldo).

Notas:
- PIN se guarda **hasheado**, nunca en texto plano.
- IDs locales (UUID) para que el respaldo a la nube deduplique sin chocar.
- Toda baja/ajuste de stock pasa por una sola función para evitar inconsistencias.

---

## Fases (Assembly Line)

> Solo se definen FASES. Las subtareas se generan al entrar a cada fase (mapear contexto →
> generar subtareas → ejecutar → validar → documentar aprendizajes).

### Fase 0 — Andamiaje
Crear el proyecto Tauri 2 + React + TS + Tailwind + Vite. Conectar `tauri-plugin-sql` con SQLite.
Configurar Drizzle y las migraciones del esquema. App abre con ventana vacía y BD creada en disco.
**Validación:** `npm run tauri dev` abre la app; el archivo `.db` se crea; una migración corre.

### Fase 1 — Acceso con PIN (multiusuario local)
Pantalla de PIN. CRUD de vendedores (admin crea/edita). Bloqueo de pantalla. Sesión local.
**Validación:** crear 2 vendedores, entrar con cada PIN, bloquear y desbloquear.

### Fase 2 — Inventario + Proveedores + Categorías
CRUD de productos (con código de barras vía lector USB), categorías y proveedores. Alerta de stock mínimo.
**Validación:** crear productos, escanear código USB y que encuentre el producto, ver alerta de bajo stock.

### Fase 3 — Ventas + Clientes
Carrito, búsqueda por nombre/código, métodos de pago, descuento de stock, recibo imprimible. CRUD de clientes.
**Validación:** vender 2 productos → stock baja → recibo se imprime → venta queda con el vendedor.

### Fase 4 — Créditos / Fiado
Marcar venta como crédito, asociar a cliente, registrar abonos, ver saldos y deudores.
**Validación:** vender a crédito → registrar abono parcial → saldo correcto → listado de quién debe.

### Fase 5 — Gastos
Registro de egresos por categoría, asociado al vendedor que lo registra.
**Validación:** registrar gastos y verlos listados/filtrados por fecha.

### Fase 6 — Devoluciones + Mermas
Devolver una venta (reajusta stock) y registrar merma (baja stock con motivo).
**Validación:** devolver una venta → stock sube; registrar merma → stock baja; ambos en historial.

### Fase 7 — Cotizaciones
Crear cotización (sin afectar stock), generar PDF, opción de convertir en venta.
**Validación:** generar PDF de cotización; convertirla en venta descuenta stock.

### Fase 8 — Reportes
Reportes de ventas, gastos, inventario y créditos. Filtros por fecha. Export PDF e impresión.
**Validación:** reporte de ventas del día/semana/mes cuadra con los registros; PDF e impresión salen bien.

### Fase 9 — Respaldo a la nube (opcional, activable)
Botón "Subir a NegocIA online": empuja el contenido del `sync_outbox` a Supabase (one-way).
La cuenta del dueño en la web consolida varias instalaciones/tiendas.
**Validación:** subir datos de una instalación → aparecen en el perfil web del dueño; subir de una
segunda instalación → la web muestra ambas tiendas. Nada se devuelve al PC.

### Fase 10 — Empaquetado USB + validación final
Generar instaladores firmados/sin firmar para Windows (`.exe`/`.msi`) y Mac (`.dmg`).
Probar instalación desde USB en un PC sin internet.
**Validación:**
- [ ] Instalar desde USB en Windows sin internet → app funciona completa
- [ ] Instalar en Mac → app funciona
- [ ] Todos los criterios de éxito del MVP cumplidos
- [ ] `npm run build` (frontend) y build de Tauri exitosos

---

## Criterios de éxito (MVP)

- [ ] Se instala desde una USB en Windows sin necesidad de internet
- [ ] Vender, fiar, registrar gastos y mover inventario funciona 100% offline
- [ ] Cada acción queda registrada con el vendedor (PIN) que la hizo
- [ ] Reportes con PDF e impresión funcionando offline
- [ ] (Opcional) Botón de subir a la nube empuja datos a la cuenta del dueño, one-way
- [ ] Corre fluido en un computador modesto

---

## Gotchas (riesgos conocidos a vigilar)

- [ ] **WebView2 en Windows viejo**: Tauri usa WebView2 (Edge). Windows 11 lo trae; Windows 10
      antiguo puede no tenerlo. Incluir el **bootstrapper de WebView2** en el instalador para que
      se instale solo si falta. (Es offline-friendly con el instalador "evergreen embebido".)
- [ ] **Firma de código**: sin firma, Windows muestra SmartScreen y Mac muestra Gatekeeper
      ("app de desarrollador no identificado"). Para los primeros clientes/demo es aceptable
      (se acepta el warning). Firmar después: Apple Developer ~$99/año, cert Windows ~$200-400/año.
- [ ] **Respaldo / pérdida de datos**: el `.db` vive en el PC del cliente. Si se daña el disco,
      pierde todo. Ofrecer "exportar respaldo a USB" desde temprano (copiar el `.db`).
- [ ] **Migraciones de esquema**: cuando salga una versión nueva, las migraciones Drizzle deben
      correr sobre la BD existente del cliente sin borrar sus datos.
- [ ] **Respaldo a la nube — deduplicación**: usar UUIDs locales y un `sync_outbox` para no subir
      dos veces ni pisar datos. Mantenerlo one-way para no caer en sincronización bidireccional.
- [ ] **Impresión de recibos**: definir si imprime en impresora normal (PDF/A4) o en impresora
      térmica de tickets (ESC/POS). La térmica es lo común en cajas — evaluar en Fase 3/8.
- [ ] **Lector de código de barras**: los USB actúan como teclado → enfocar el input correcto al
      escanear. Validar que el "Enter" automático del lector no envíe el formulario sin querer.

## Anti-patrones

- NO envolver la web en Tauri — es un producto nativo con BD local propia.
- NO sincronización bidireccional con la nube — solo subir (one-way).
- NO meter IA, voz, ni verticales de nicho en el MVP.
- NO guardar PINs en texto plano.
- NO acoplar la UI directo a SQLite — pasar siempre por la capa `data/` de repositorios.
- NO ignorar errores de TypeScript.

---

## Relación con los otros proyectos

- `negocia` (web) — fuente de UI/lógica a reciclar. Sigue siendo el SaaS cloud.
- `negocia-desktop` (Electron shell, M1) — experimento que envuelve la web. **Este plan lo
  reemplaza como el camino "real" de escritorio.** Decidir luego si `negocia-desktop` se archiva.
- `negocia-pos` (este) — el programa contable offline nativo.

---

## Siguiente paso concreto

1. Abrir Claude Code en `/Users/user/workspace/negocia-pos`.
2. Ejecutar **Fase 0**: andamiar Tauri 2 + React + TS + Tailwind + Vite + SQLite (tauri-plugin-sql) + Drizzle.
3. Seguir las fases en orden (cada una validada antes de pasar a la siguiente).

*Plan creado tras conversación con Yojhan (Opus 4.8). No se ha escrito código aún.*
