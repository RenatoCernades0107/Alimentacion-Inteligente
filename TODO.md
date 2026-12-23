# TODO — Prototipo Alimentación Inteligente

Ver [specs.md](specs.md) para los requerimientos y [README.md](README.md) para levantar el proyecto.

## Fuentes de datos (investigado)
- **Productos de supermercados peruanos:** Plaza Vea, Wong, Tottus y Tambo, unidos entre cadenas y con las tiendas donde se venden.
- **Productos empaquetados + imágenes + código de barras (resto):** Open Food Facts (gratis, sin API key).
- **Insumos genéricos con imagen:** catálogo propio de 284 alimentos (es/en) con imágenes de TheMealDB y emoji de respaldo.
- **Vida útil estimada de genéricos:** días según USDA FoodKeeper.
- **Recetas:** 90 recetas propias (61 Perú / 29 USA, estas últimas desactivadas) con ingredientes mapeados al catálogo.

## 0. Setup
- [x] Proyecto Next.js 16 + git
- [x] shadcn/ui y componentes base
- [x] PWA: manifest, íconos, meta tags iOS, safe areas, service worker (solo push)
- [x] i18n es/en (idioma elegido por cada usuario)
- [x] Layout móvil con navegación inferior

## 1. Supabase
- [x] Migraciones + RLS por familia y rol (validado con pruebas en Postgres embebido)
- [x] Login con Google (+ dev login solo en desarrollo)
- [x] Onboarding: crear familia, comidas por día, idioma

## 2. Familia e invitaciones
- [x] Links de un solo uso por rol, vencen a los 7 días, se regeneran solos
- [x] Aceptar invitación · compartir con Web Share · lista y remoción de miembros

## 3. Inventario
- [x] Buscador con imágenes (genéricos + productos de marca + propios), tolerante a tildes y errores
- [x] Escaneo de código de barras
- [x] Crear alimento propio
- [x] Vencimiento estimado para genéricos / manual para empaquetados
- [x] Lista por vencimiento · editar / eliminar
- [x] Predictor de vencimiento por tipo de alimento y lugar de guardado (ambiente / refrigerador / congelador) · el selector solo aparece si hay más de una opción segura (`src/lib/shelf-life.ts`)
- [x] Madurez (verde / maduro) en frutas que maduran después de cosechadas, p. ej. la palta
- [x] Consejos de conservación es/en (palta verde en el refri madura mal, tomate, papa, pan, carnes, sobras…) y avisos según el lugar elegido
- [x] Cambiar el lugar de un alimento ya guardado recalcula el vencimiento

## 4. Recetas y sugerencias
- [x] Seed de recetas Perú / USA
- [x] Filtros por país y tipo de comida · modos "con lo que tengo" / "todas"
- [x] Detalle de receta con ingredientes que tienes/faltan → agregar al calendario
- [x] Recetas propias: crear con ingredientes del catálogo (o alimentos propios), pasos, porciones y kcal calculadas al guardar
- [x] Editar una receta del catálogo guarda automáticamente tu versión en "Mis recetas" (la original no cambia; sin duplicados)
- [x] Favoritas por usuario (corazón en tarjetas y detalle) · pestañas Todas / Mis recetas / Favoritas
- [x] Permisos por RLS: recetas propias visibles para la familia, escritura solo por funciones SQL (`supabase/tests/recipes_rls.sql`)

## 5. Calendario
- [x] Vista semanal con franjas según comidas por día
- [x] Recurrencias (diaria, lun–vie, semanal, quincenal, mensual)
- [x] Editar/eliminar preguntando "solo esta" o "toda la recurrencia"
- [x] Propuestas de hijos → padres aceptan/rechazan
- [x] Completar comida → descuenta ingredientes

## 6. Notificaciones push
- [x] Web Push (VAPID) + guía para instalar en iPhone
- [x] Cron diario: vencimientos (7 y 1 día), día sin comidas, comidas sin completar
- [x] Push a padres al recibir una propuesta

## 7. Peso, metas y calorías
- [x] Datos por persona (sexo, nacimiento, estatura, actividad) y registro de pesos con gráfico de tendencia
- [x] Slider de meta (bajo peso ← recomendado → sobrepeso), ritmo, kcal diarias y plazo
- [x] Menores: kcal de crecimiento (IOM), sin metas de bajar; integrantes sin cuenta administrados por los padres
- [x] Privacidad por RLS: escritura solo por RPC, padres ven a menores, un adulto no ve a otro (`supabase/tests/body_rls.sql`)
- [x] kcal aproximadas en los 284 alimentos y las 57 recetas (`supabase/data/nutrition.mjs`)
- [x] Chip de kcal en comidas y recetas; tabla de porciones por integrante; ajustar porciones y descontar lo ajustado
- [x] kcal manual en comidas sin receta y en alimentos propios
- [x] Recordatorio para pesarse (cron diario)
- [x] kcal y macros de 266 alimentos importados de USDA FoodData Central SR Legacy (`node scripts/import-usda.mjs` → `supabase/data/usda.mjs`); los 18 sin equivalente (sobre todo peruanos) siguen estimados de las Tablas Peruanas
- [ ] Clasificación del IMC de menores de 5–19 años con las tablas de la OMS (hoy solo se muestra el IMC y un aviso pediátrico)
- [ ] Confirmar los cortes de IMC de adultos mayores con la tabla del INS y los coeficientes del IOM con la publicación original
- [ ] Modo embarazo / lactancia, resumen de kcal del día y "quién come" en cada comida (fuera de la primera versión)

## 8. Calendario como inicio y Chef IA
- [x] El calendario es la pantalla de inicio; propuestas, comidas sin marcar y por vencer como píldoras arriba (`/calendar` redirige)
- [x] Macros por 100 g en los 284 alimentos y por porción en las recetas (calculados de los ingredientes)
- [x] Macros visibles en alimentos (inventario), tarjetas y detalle de recetas, y en las comidas (por porción y por integrante); macros opcionales en alimentos propios
- [x] Chef IA: objetivo → calibrar gusto deslizando platos → plan por día con kcal y macros vs. meta → chat → al calendario
- [x] Plan de respaldo sin IA y validación de las respuestas de la IA (`src/lib/chef.test.ts`)
- [ ] Probar el Chef con la llave real de InferHub y ajustar el prompt con conversaciones reales
- [ ] Límite de uso del Chef por familia (hoy solo se limita el largo de los mensajes y del historial)

## 9. Lista de compras con precios
- [x] Pantalla `/shopping`: lo que falta comprar en los días elegidos, con selector de tienda (Plaza Vea, Wong, Tottus)
- [x] La familia elige el producto de cada alimento en cada tienda (se recuerda); opciones ordenadas por lo más barato para la cantidad que falta o por precio por kg / L
- [x] Precio de hoy (consultado a la tienda), precio tachado, promedio guardado desde el primer registro y promedio entre tiendas; total estimado
- [x] Cantidad a llevar: paquetes redondeados hacia arriba, o kilos de a lo que vende la tienda (unitMultiplier); unidades ↔ gramos con `g_per_unit` (`src/lib/prices/pricing.test.ts`)
- [x] Historial: cada precio consultado se guarda por día (`store_prices`); cron diario `/api/cron/prices` para los productos elegidos
- [x] Reporte `/shopping/report`: canasta, curva, promedio / mínimo / máximo y variación de cada producto en el último año
- [x] PDF con la tienda elegida: producto, cantidad, precio por fila y total
- [x] Permisos por RLS (`supabase/tests/shopping_rls.sql`)
- [ ] Tambo: no publica precios por producto
- [ ] Confirmar que Vercel (servidores fuera de Perú) puede consultar las APIs de las tiendas; si alguna bloquea, mover la consulta a otro lado

## 10. Pendiente
- [ ] Levantar Supabase (local o en la nube) y probar el flujo completo de punta a punta
- [ ] Configurar credenciales de Google OAuth
- [ ] Deploy (Vercel + Supabase) y probar en iPhone real
- [x] Fotos para las recetas: las del catálogo en `public/recipes`; las propias se generan con IA al mostrarse
