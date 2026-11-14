# Auditoría NegocIA POS — seguridad, rendimiento, bugs y redundancias

Fecha: 2026-11-13 · Rama revisada: `fix/voz-cantidad-precio` · 9.500 líneas.
Alcance: toda la lógica (servicios, base de datos, Rust, sincronización, voz) leída completa.
De las pantallas se leyeron completas ventas, menú principal, nube, respaldo, devoluciones,
vendedores e historial; el resto (caja, fiados, inventario, gastos, cotizaciones, recibo,
login) se revisó solo por búsquedas puntuales, así que ahí puede haber detalles sin detectar.

Estado general: la base es sana (tipos pasan sin errores, ventas/abonos/devoluciones
son atómicas, PIN con hash, sin secretos en el repo). Los problemas están en
**plata que no cuadra en casos puntuales**, **la nube que se queda atrás en silencio**,
**la licencia fácil de saltar** y **pantallas que se van a poner lentas con un año de datos**.

## Estado de los arreglos (rama `fix/auditoria`)

Verificado con: tipos sin errores, 106 pruebas automáticas en verde (incluye una
que corre ventas, fiados, devoluciones, caja, reportes y nube contra una base SQLite
real con las migraciones de verdad), compilación web y Rust en verde.
**No verificado:** la app instalada no se abrió ni se probó la subida contra el servidor.

| Lote | Estado |
|------|--------|
| 0 — Pruebas | Hecho |
| 1 — Bugs de plata | Hecho (1.1 a 1.5) |
| 2 — Bugs sencillos | Hecho (2.1 a 2.9) |
| 3 — Nube | Hecho 3.1, 3.2, 3.4, 3.5, 3.6 · **Pendiente 3.3** (requiere cambio en `negocia-web`) |
| 4 — Rendimiento | Hecho (4.1 a 4.5) |
| 5 — Seguridad y limpieza | Hecho 5.1 a 5.5 y 5.7 · 5.6 parcial (fechas unificadas; las etiquetas de método siguen en dos archivos) · 5.1 (política de contenido) falta probarla en la app instalada |
| 6 — Decisiones | **Pendiente**: licencia (6.1), permisos del vendedor (6.2), subir drizzle (6.3), columna vieja de método (6.4) |

Límites que quedaron a propósito:
- Devolución de un fiado ya abonado en parte: si lo devuelto supera el saldo, la diferencia
  no se registra (hay que devolverla al cliente por fuera).
- Los abonos de fiado siempre cuentan como efectivo en Caja (la tabla no guarda forma de pago).
- Los respaldos USB hechos ANTES de este cambio siguen llevando el token de la nube.
- Restaurar un respaldo manual nuevo obliga a reconectar la caja en la pestaña Nube.

---

Modelos: **H** = Haiku 5.5 (el más barato, cambios mecánicos) · **S** = Sonnet 5.5
(lógica de plata o varios archivos). Ningún arreglo necesita un modelo más caro.

---

## Lote 0 — Red de seguridad (hacer primero) · S

| # | Qué | Dónde | Arreglo |
|---|-----|-------|---------|
| 0.1 | La lógica de plata no tiene ni una prueba. Solo existe `voz-parser.test.ts`, que ni siquiera tiene comando `npm test`. Sin pruebas, un modelo barato puede romper el cuadre de caja sin que nadie lo note. | `package.json`, `tsconfig.json:22` | Instalar vitest, agregar `npm test`, y pruebas de: total de venta, reparto de abonos, tope de devolución, efectivo esperado de caja, ganancia del reporte. Extraer los cálculos a funciones puras para poder probarlos. |

---

## Lote 1 — Bugs de plata · S

| # | Qué pasa en el negocio | Dónde | Arreglo |
|---|------------------------|-------|---------|
| 1.1 | **Devolver un producto de una venta fiada NO baja la deuda del cliente.** El cliente devuelve y sigue debiendo lo mismo. Caja y Reportes asumen que sí baja. | `returns-repo.ts:70-115` (no toca `credits`); supuesto en `cash-repo.ts:66` y `reports-repo.ts:199` | En la misma transacción: si la venta tiene crédito, restar precio × cantidad del saldo, marcar `pagado` si llega a 0, `synced=false`. |
| 1.2 | **La ganancia de meses pasados cambia** cuando hoy editas el costo de un producto. El reporte usa el costo actual, no el del día de la venta. | `reports-repo.ts:167-185`; `sale_items` no guarda costo | Migración: columna `costo_unit` en `sale_items` (rellenar con el costo actual), guardarla al vender, usarla en el reporte y enviarla en la sync. |
| 1.3 | Convertir una cotización en venta son dos pasos sueltos: si el PC se apaga en medio, la cotización se puede cobrar dos veces. Además la venta queda sin forma de cobro. | `quotes-repo.ts:108-122` | Que `registrarVenta` acepte consultas extra dentro de su transacción; pasar `pm-efectivo`/`efectivo`. |
| 1.4 | Las ventas con tarjeta se suman como "Transferencia" en el total del reporte y en el historial. | `sales-view.tsx:30-34`, `reports-repo.ts:115-120`, `sales-history.tsx:14` | Leer `metodo_tipo` en vez del enum viejo `metodo_pago` (ver 5.3). |
| 1.5 | La cotización suma sin redondear y la venta redondea a pesos: el total de la cotización puede no coincidir con lo que se cobra. | `quotes-repo.ts:35` vs `sales-repo.ts:67` | Un solo `calcularTotal` compartido. |

---

## Lote 2 — Bugs sencillos · H

| # | Qué pasa | Dónde | Arreglo |
|---|----------|-------|---------|
| 2.1 | "Vendido hoy" del Historial solo suma las últimas 100 ventas. Un local con más de 100 ventas al día ve un número menor al real. | `sales-history.tsx:40`, `sales-repo.ts:156` | Consulta aparte: `SUM(total)` de ventas desde las 00:00. |
| 2.2 | **El carrito se pierde** si el cajero cambia de pestaña o bloquea la pantalla a media venta. | `sales-view.tsx:41`, `main-shell.tsx:149`, `App.tsx:64` | Mover el carrito (y cliente/forma elegidos) a un store de zustand. |
| 2.3 | El botón "+" del carrito deja vender más de lo que hay; la venta deja el stock en 0 sin avisar y una devolución posterior infla el inventario. | `sales-view.tsx:142-148`, `sales-repo.ts:117` | Validar stock en `cambiarCantidad` igual que en `agregar`. |
| 2.4 | Borrar un cliente que tiene fiados falla a medias: sus ventas ya quedaron sin cliente pero el cliente sigue ahí. | `customers-repo.ts:48-52` | Si tiene créditos, no dejar borrar (mensaje claro). Si no, hacerlo en una transacción. |
| 2.5 | El único administrador puede cambiarse a "vendedor" y nadie vuelve a entrar a las pestañas de admin. | `users-manager.tsx:118`, `users-repo.ts:64-90` | Impedir quitar el rol o desactivar al último admin activo. |
| 2.6 | Registrar o borrar una merma son pasos sueltos (si falla en medio, el stock no cuadra) y el stock se lee y luego se escribe. | `wastage-repo.ts:42-50,77-85`, `products-repo.ts:155-168` | Usar `ejecutarTransaccion` con resta relativa en SQL, como las ventas. |
| 2.7 | Los gastos nuevos se guardan sin forma de pago (queda vacío), aunque la columna existe. | `expenses-repo.ts:44-52` | Guardar `pm-efectivo` / `efectivo` por defecto. |
| 2.8 | Dos productos pueden tener el mismo código de barras; el lector agrega cualquiera de los dos. | `products-repo.ts:134-148` | Validar duplicado al crear y editar. |
| 2.9 | Ediciones que **nunca suben a la nube** porque no se marcan como pendientes: editar cliente, editar proveedor, desactivar/reactivar producto, productos al borrar su proveedor. | `customers-repo.ts:44`, `suppliers-repo.ts:41,55`, `products-repo.ts:171-178` | Agregar `synced: false` en cada actualización. |

---

## Lote 3 — Nube (sincronización) · S

| # | Qué pasa | Dónde | Arreglo |
|---|----------|-------|---------|
| 3.1 | **Todo lo pendiente se sube en un solo envío sin límite.** Un local con meses de historia supera el tope del servidor (4,5 MB en Vercel) y la subida falla para siempre, en silencio. | `sync-uploader.ts:39-51`; error tragado en `main-shell.tsx:79` | Subir por tandas (ej. 500 filas) respetando el orden: formas de cobro → catálogos → ventas → líneas → resto. |
| 3.2 | Lo que cambia mientras se está subiendo queda marcado como "ya subido": el stock en la web se queda viejo hasta el próximo cambio. | `sync-uploader.ts:63-94` | Marcar subido solo si la fila no cambió desde que se recolectó (contador de versión o `updated_at`). |
| 3.3 | Borrar un gasto, cliente, proveedor o forma de cobro no avisa a la web: allá siguen existiendo y los números del POS y la web dejan de coincidir. | `expenses-repo.ts:77`, `customers-repo.ts:51`, `suppliers-repo.ts:56`, `payment-methods-repo.ts:136`; solo 3 tablas en `sync-tombstones.ts:6` | Registrar lápida en esos borrados. **Requiere también cambio en el repo de la web** (`negocia`) para aceptar esas tablas. |
| 3.4 | El dueño no se entera si la nube lleva días sin subir. | `main-shell.tsx:77-84` | Guardar el último error y mostrar un aviso discreto en la pestaña Nube / encabezado. |
| 3.5 | Cada sincronización (y abrir la pestaña Nube solo para contar pendientes) carga todas las líneas de venta, productos y clientes en memoria. | `sync-collector.ts:81-95`, `sync-view.tsx:22` | Contar con `COUNT(*)`; traer solo los nombres de los ids que se van a subir. |
| 3.6 | El token de la nube se guarda en texto plano y **viaja dentro de cada respaldo USB** (el comentario de la migración dice que va cifrado; no es cierto). Quien tenga un respaldo puede subir datos a la cuenta del dueño y usar el dictado por voz a tu costo. Los PIN también van ahí y un PIN de 4-6 dígitos se rompe en horas. | `schema.ts:237`, `link-repo.ts:73-80`, `0005_sync.sql:19`, `db/index.ts:36-40` | Respaldo manual sin la fila `cloud_link` (comando en Rust que limpia la copia), o token en el llavero del sistema. |

---

## Lote 4 — Rendimiento · S (4.1) y H (resto)

| # | Qué pasa | Dónde | Arreglo | Modelo |
|---|----------|-------|---------|--------|
| 4.1 | **Caja, Reportes y Actividad cargan TODAS las ventas, líneas, gastos y abonos de la historia** cada vez que se abren, y filtran en memoria. Con un año de datos son segundos de pantalla congelada en un PC modesto, y empeora cada mes. | `cash-repo.ts:51-57`, `reports-repo.ts:147-157`, `activity-repo.ts:44-52` | Filtrar por fecha y sumar en SQL (`WHERE fecha >= ?`, `SUM`, `GROUP BY`). Depende del Lote 0. | S |
| 4.2 | Faltan índices: buscar las líneas de una venta o los abonos de un crédito recorre la tabla completa. | Migraciones: falta en `sale_items(sale_id)`, `credit_payments(credit_id)`, `credits(cliente_id)`, `returns(sale_id)`, `expenses(fecha)`, `credit_payments(fecha)`, `returns(fecha)`, `wastage(fecha)` y `synced` de `sale_items`, `credit_payments`, `customers`, `suppliers`, `payment_methods` | Migración nueva con `CREATE INDEX IF NOT EXISTS` y registrarla en `lib.rs`. | H |
| 4.3 | Para mostrar un nombre se carga la tabla entera de productos, clientes o vendedores (8 lugares). Causa de fondo: el puente con la base pierde columnas con nombre repetido, por eso se evitaron los JOIN. | Causa: `db/index.ts:61`. Uso: `sales-repo.ts:161-196`, `returns-repo.ts:43`, `wastage-repo.ts:59`, `expenses-repo.ts:62`, `credits-repo.ts:59,116`, `cash-repo.ts:179` | Helper compartido `nombresPorId(tabla, ids)` que trae solo `id, nombre` de los ids necesarios. | H |
| 4.4 | La pantalla de ventas dibuja todos los productos como tarjetas y recarga el catálogo completo tras cada cobro. Con 2.000+ productos el buscador se siente pesado. | `sales-view.tsx:188,217` | Mostrar máximo ~60 y pedir seguir escribiendo; tras cobrar, actualizar solo el stock de lo vendido. | H |
| 4.5 | La grabación de voz no tiene límite de tiempo (si se queda encendida, crece la memoria y el envío). | `voz-service.ts:47-67`, `voz-bar.tsx:58` | Cortar sola a los 30 segundos. | H |

---

## Lote 5 — Seguridad de la app y limpieza · H

| # | Qué | Dónde | Arreglo |
|---|-----|-------|---------|
| 5.1 | La app no tiene política de contenido (CSP apagado) y la pantalla puede ejecutar cualquier SQL y **borrar cualquier archivo del PC** por ruta. Hoy no hay por dónde inyectar código, pero no hay segunda barrera si algún día lo hay. | `tauri.conf.json:24`, `capabilities/default.json:10`, `lib.rs:72-79` | CSP estricto (`default-src 'self'` + conexión solo a negocia-col.vercel.app); `borrar_archivo` solo acepta archivos `.db`. |
| 5.2 | La versión de producción permite llamar a `http://localhost:3000`. | `capabilities/default.json:19` | Quitarlo (dejarlo solo para desarrollo). |
| 5.3 | El bloqueo por PIN errado se reinicia cerrando y abriendo el programa; no hay bloqueo automático por inactividad. | `auth-store.ts:64-70` | Guardar el bloqueo en disco; bloquear tras X minutos sin uso. |
| 5.4 | Restaurar acepta cualquier archivo SQLite, aunque no sea de NegocIA (queda copia `.anterior`, pero el programa abre roto). | `lib.rs:84-95` | Verificar que existan las tablas `sales` y `users` antes de reemplazar. |
| 5.5 | Código muerto: `crearCredito`, `listarBajoStock`, `estaVinculado`, `listarDevoluciones` (además usa el precio actual, no el vendido), `segundosBloqueo`. | `credits-repo.ts:35`, `products-repo.ts:108`, `link-repo.ts:36`, `returns-repo.ts:118`, `auth-store.ts:113` | Borrar. |
| 5.6 | Lógica duplicada: inicio de periodo (`reports-repo.ts:83` = `activity-repo.ts:24`), "es hoy" (`cash-repo.ts:7`, `sales-history.tsx:41`), precio de línea por venta+producto (`cash-repo.ts:70`, `reports-repo.ts:201`, `sync-collector.ts:116`), etiquetas de método (`sales-history.tsx:14`, `receipt-modal.tsx`, `reports-repo.ts:102`). | — | Un archivo `shared/lib/fechas.ts` y helpers compartidos. |
| 5.7 | `await getDb()` sobre una función que no es asíncrona (inofensivo, confunde). | `payment-methods-repo.ts` (6 veces) | Quitar el `await`. |

---

## Lote 6 — Necesitan tu decisión antes de tocar código · S

| # | Qué | Dónde | Decisión |
|---|-----|-------|----------|
| 6.1 | **La licencia se salta fácil.** (a) La prueba de 15 días se cuenta desde una fecha guardada en la base: borrar `negocia.db` o atrasar el reloj la reinicia. (b) El código de activación no está atado al equipo ni vence: un cliente paga una vez y lo instala en todos los PC que quiera; además viaja dentro de los respaldos. | `license-repo.ts:15-31`, `licencia.ts:30-45`, `generar-licencia.mjs:29` | Recomendado: atar el código al equipo (el cliente te manda un "código del equipo" y tú generas la licencia para ese PC) y guardar la fecha de primer uso también fuera de la base. Cambia tu proceso de venta: un paso más por instalación. |
| 6.2 | Un vendedor (no admin) puede borrar gastos, borrar mermas, borrar clientes, desactivar productos, cambiar precios y costos, y ver la utilidad del negocio. Solo 5 pestañas son de admin. | `main-shell.tsx:50-65` | Recomendado: borrados, edición de costos y Reportes solo para admin. |
| 6.3 | `drizzle-orm` 0.36 tiene una vulnerabilidad alta conocida (inyección SQL en identificadores). Aquí no es explotable (ningún nombre de tabla viene del usuario), pero conviene subir a ≥ 0.45.2. Es salto de versión con cambios. | `package.json` | Hacerlo después del Lote 0, con las pruebas ya puestas. |
| 6.4 | En `sales` hay 4 columnas para decir cómo se pagó: `metodo_pago`, `metodo_pago_id`, `metodo_tipo`, `es_credito`. Caja y Reportes leen la vieja, el desglose lee la nueva. | `schema.ts:97-106` | Recomendado: dejar de leer la vieja (se sigue escribiendo para la web) — va junto con 1.4 y 4.1. |

---

## Orden sugerido y costo

1. **Lote 0** (S) — pruebas. Sin esto no conviene dejar a Haiku tocar plata.
2. **Lote 2 y Lote 5** (H) — 16 arreglos mecánicos, el grueso del trabajo al menor precio.
3. **Lote 1** (S) — plata. 1.1 es el más urgente de todos.
4. **Lote 4** — 4.2 a 4.5 (H), 4.1 (S).
5. **Lote 3** (S) — nube. 3.3 toca también el repo de la web.
6. **Lote 6** — cuando decidas.

Reparto: **20 arreglos con Haiku, 17 con Sonnet, 0 con modelos caros.**
Los lotes comparten archivos (`sales-view.tsx`, `sales-repo.ts`, `returns-repo.ts`),
así que van uno tras otro, no en paralelo.
