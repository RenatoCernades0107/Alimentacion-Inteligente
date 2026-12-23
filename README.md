# Alimentación Inteligente

PWA para gestionar el inventario de comida de la familia y planificar sus comidas. Ver [specs.md](specs.md) y [TODO.md](TODO.md).

**Stack:** Next.js 16 (App Router) · shadcn/ui (Base UI) · Supabase (Postgres, Auth con Google) · next-intl (es/en) · Web Push.

## Estructura

| Ruta | Qué hay |
| --- | --- |
| `src/app/(app)/` | Pantallas: Calendario (inicio, ver abajo), Alimentos, Chef IA, Recetas, Familia y `weight/[id]` (peso, meta y calorías de cada integrante) |
| `src/components/agenda/`, `src/lib/agenda-layout.ts` | Calendario del inicio: vistas, rejilla horaria, vista Mes y la lógica pura de rangos y solapamientos |
| `src/app/actions/` | Server actions (inventario, comidas, familia, push) |
| `src/app/api/off/` | Proxy a Open Food Facts (búsqueda y código de barras) |
| `src/app/api/cron/daily/` | Recordatorios diarios (vencimientos, días sin comidas, comidas sin completar) |
| `src/lib/` | Lógica: recurrencias, sugerencias, unidades, push, y el cálculo de peso y calorías (`body.ts`, `nutrition.ts`, `portions.ts`, `family-targets.ts`) |
| `src/lib/chef*.ts`, `src/components/chef/` | Chef IA: lógica del planificador (`chef.ts`), llamada a la IA (`chef-ai.ts`), borradores (`chef-drafts.ts`), búsqueda web (`web-search.ts`) y pantallas |
| `src/app/api/recipes/[id]/image/` | Genera con IA la foto de una receta que no tiene (`src/lib/dish-image.ts`) |
| `src/app/api/meals/[id]/portions/` | Tabla de porciones de una comida (se pide al abrirla) |
| `src/lib/plan-review*.ts`, `src/app/api/plan-review/`, `src/components/plan-review/` | "Opinión IA": revisión honesta del plan de comidas (ver abajo) |
| `supabase/tests/` | Pruebas de permisos (RLS + funciones) en SQL: `body_rls.sql`, `recipes_rls.sql`, `chef_drafts_rls.sql`, `chef_shares_rls.sql`, `shopping_rls.sql` (se corren igual: sobre una base desechable con migraciones y seed aplicados) |
| `supabase/migrations/` | Esquema, RLS (permisos padres/hijos) y funciones |
| `supabase/data/` | Catálogo de alimentos, sus kcal y macros (`nutrition.mjs`), vitaminas y minerales (`micros.mjs`) y recetas (las de Perú se ofrecen; las de USA están desactivadas, ver `src/lib/recipe-catalog.ts`) → `node scripts/build-seed.mjs` genera `supabase/seed.sql` |
| `messages/` | Textos en español e inglés |

## Peso, metas y calorías

Cada integrante (con cuenta o **sin cuenta**, como un bebé) tiene una ficha en `/weight/[id]`: sexo, fecha de nacimiento, estatura, actividad, registro de pesos con gráfico de tendencia y una **meta de peso** con un control que muestra bajo peso ← recomendado → sobrepeso. De ahí salen sus kcal diarias y un plazo; cada comida muestra sus kcal y una **tabla de porciones** por integrante.

- **Adultos (≥ 18):** metabolismo basal Mifflin–St Jeor × nivel de actividad (1.2–1.9). El peso recomendado es el de IMC 22 (25.5 desde los 60). Ritmos suave / recomendado / rápido (0.25 / 0.5 / 1 % del peso por semana; subir: 0.25 / 0.5 / 0.75 %) con topes: déficit ≤ 25 %, ingesta ≥ 1200 (mujer) o 1500 (hombre) kcal y ≥ el metabolismo basal, superávit ≤ 500 kcal. El plazo se simula semana a semana recalculando el objetivo con el peso nuevo. Se usa el peso **tendencia** (promedio móvil exponencial), no el último pesaje suelto.
- **Menores (< 18):** nunca hay metas de bajar de peso; las kcal cubren el crecimiento (ecuaciones del IOM, DRI 2005) y las administran los padres. No se calculan porciones para menores de 12 meses.
- **Porciones:** las kcal del día se reparten por comida (3 comidas: 25 % desayuno, 40 % almuerzo, 35 % cena; con 4 o 5 se suman meriendas) y la porción de cada uno es su parte dividida entre las kcal de una porción de la receta, al ¼ más cercano (entre ¼ y 2). Si la familia necesita más o menos porciones que las que rinde la receta, se puede **ajustar** (`meals.portion_scale`): los ingredientes se muestran multiplicados y al completar la comida se descuenta del inventario lo ajustado.
- **Privacidad:** cada persona ve lo suyo; los padres ven y editan los datos de los menores de 18 años de la familia (con o sin cuenta). Un adulto no ve el peso de otro. Las tablas nuevas solo se leen (RLS) y **toda escritura pasa por funciones SQL** que validan permisos y rangos. La tabla de porciones solo recibe kcal y porciones derivadas, nunca pesos ni metas.
- **Límites:** las kcal de los alimentos son **aproximadas** (ver abajo); no hay modo embarazo/lactancia; solo unidades métricas (kg, cm). Es orientativo y no reemplaza a un nutricionista ni a un médico.

Pruebas: `npm test` (fórmulas, porciones, datos de nutrición, traducciones) y `supabase/tests/body_rls.sql` (permisos; ver el encabezado del archivo, corre sobre una base desechable con migraciones y seed aplicados).

## Calendario (inicio)

Estilo Google Calendar, con vistas **Día / 3 días / Semana / Mes** (por defecto 3 días; se recuerda la última elegida en una cookie y la URL lleva `?date=` y `?view=`). En Día / 3 días / Semana cada comida es un bloque en una rejilla de 24 h, del color de su franja, con línea roja de la hora actual y una barrita bajo cada día con el % de la meta de kcal de quien mira; en Semana los nombres se cortan con "…". Las propuestas de los hijos van con borde punteado y las completadas con ✓ y atenuadas. En Mes cada día muestra chips por comida y al tocarlo aparece su agenda abajo. Se desliza ← → para cambiar de periodo, "+" agrega una comida y tocar un hueco vacío la crea en ese día, en la franja más cercana y a esa hora. Los padres **mantienen presionada** una comida (~0,4 s) y la **arrastran** a otra hora (cada 15 min) u otro día; si la sueltan sin moverla pueden escribir la hora. Cada franja tiene una hora por defecto que se cambia en Familia → Ajustes (`families.slot_times`) y cada comida puede tener la suya (`meals.time`, o `meal_series.time` para toda la recurrencia). Los avisos (propuestas, comidas sin marcar, alimentos por vencer) están detrás de la campana del encabezado.

## Chef IA

Pestaña central con una interfaz de chat al estilo ChatGPT para armar planes de comidas de hoy, mañana o la semana:

- **Borradores:** cada conversación es un borrador (mensajes + plan + ajustes) que se guarda solo en la tabla `chef_drafts` (personal: RLS por usuario y familia). El menú ☰ lista los borradores (hoy / últimos 7 días / anteriores) para abrirlos, buscarlos, renombrarlos, duplicarlos o eliminarlos; ✏️ empieza uno nuevo. El título lo propone la IA en su primera respuesta. Un borrador de días pasados se reusa desde hoy (se corren sus fechas). El borrador de la versión anterior (en `localStorage`) se importa una vez.
- **Chat:** pantalla inicial con sugerencias ("Arma mi semana", "Mañana alto en proteína", "Usa lo que vence", dudas de nutrición) y la opción de **calibrar el gusto** deslizando ~12 platos (→ me gusta / ← paso). Las respuestas admiten negrita y listas, se pueden copiar y, cuando cambian el plan, muestran una tarjeta para ir a él. Respuestas rápidas sugeridas por el Chef.
- **Ajustes** (⚙️): objetivo (bajar grasa, ganar músculo, mantener, comer más sano o energía; a los menores no se les ofrece bajar), días y preferencias ("con lo que tengo", "lo que vence", rápido, sin carne). La meta de kcal sale de `/weight`; los macros se reparten según el objetivo (`GOAL_SPLIT` en `src/lib/chef.ts`).
- **Plan:** por día, con un anillo de kcal y barras de proteína / carbos / grasa frente a la meta (porción de quien mira, igual que el calendario). Cada plato se cambia deslizando alternativas, se quita, se **copia y se pega** en otra franja, y un día entero se copia y pega en otro día o en todos (lo copiado queda en el dispositivo, así que también sirve entre borradores). El plan se puede copiar como texto para compartirlo.
- **Al calendario:** los padres lo agregan como comidas planificadas; los hijos lo envían como propuestas (un solo aviso a los padres). Las franjas que ya tienen comida nunca se tocan. El borrador queda guardado.
- **Compartir por link** (como "compartir chat" de ChatGPT/Claude): el botón compartir publica una *foto* del borrador (plan + conversación + ajustes) en `chef_shares` y da un link `/s/<token>`. Cualquiera con el link lo ve, incluso sin cuenta (función `get_chef_share`, que solo devuelve la foto y el primer nombre del dueño; los platos se guardan con nombre, foto, kcal y macros, nunca el inventario). "Seguir editando" lo copia como borrador propio de quien lo abre; el dueño vuelve a su borrador. Lo que se cambie después no se ve hasta "Actualizar con los últimos cambios"; "Dejar de compartir" desactiva el link.
- **Si algo falla:** cada llamada a la IA tiene un plazo (70 s en total, sin los reintentos automáticos del SDK) y se reintenta una vez si la respuesta llega vacía o con JSON mal formado. Si la IA no responde y se pidió un plan (botón o mensajes como "arma mi semana"), se arma el plan base. Si el borrador no se puede guardar en la base, queda una copia en el dispositivo y se reintenta al volver.

**IA:** el prompt (`src/lib/chef-ai.ts`) define el rol (nutricionista-cocinero), principios para un buen plan (proteína repartida, variedad, equilibrio, ajuste al objetivo) y un método para diseñarlo: primero reparte las proteínas de la semana, luego elige platos y al final revisa cada día. De cada plato el modelo ve su % de proteína, su fuente (ave, pescado, menestra…), los gramos de verdura y fruta y si es fritura (`src/lib/dish-traits.ts`), y del borrador recibe una revisión ya calculada con la porción de la persona (`checkPlan`: proteína o kcal lejos de la meta, poca verdura, misma proteína en almuerzo y cena, mucha carne roja…). Al armar planes usa más razonamiento (`reasoning_effort` medio) que en cambios puntuales. El prompt también define qué devolver en cada caso y límites de seguridad (menores, condiciones médicas, mínimo de kcal, solo temas de comida y salud). La IA solo elige recetas del catálogo visible para la familia (por slug); kcal y macros los calcula la app, y todo lo que responde se valida (`sanitizeReply`). Si la IA no está disponible, el Chef arma un plan base con reglas (`fallbackPlan`), que también alterna proteínas, limita la carne roja y evita dos frituras el mismo día.

**Búsqueda web:** con `TAVILY_API_KEY`, el Chef puede llamar la herramienta `buscar_web` (tool calling, `completeJsonWithTools` en `src/lib/ai.ts`) para dudas de nutrición o salud. La restricción no depende solo del prompt: la búsqueda solo consulta una lista cerrada de sitios de salud y alimentación (OMS, OPS, FAO, MINSA/INS, NIH, CDC, Harvard, Mayo Clinic…; `HEALTH_DOMAINS` en `src/lib/web-search.ts`), rechaza consultas que no son de alimentación o salud y descarta resultados de otros sitios. Las fuentes que se muestran son solo URLs que de verdad devolvió la búsqueda.

**Macros:** proteína, carbohidratos y grasa por 100 g de cada alimento del catálogo (`macros` en `supabase/data/nutrition.mjs`, mismas fuentes que las kcal y también aproximados). Los de una receta se calculan de sus ingredientes al leerla (`macrosPerServing`), así que también funcionan para recetas propias.

**Vitaminas y minerales:** fibra, calcio, hierro, magnesio, potasio, sodio, zinc y vitaminas A (µg RAE), C, D, B12 y folato (µg DFE) por 100 g de cada alimento del catálogo en `supabase/data/micros.mjs` (se guardan en `foods.micros_100g`). Salen de la misma fila de USDA FoodData Central SR Legacy que las kcal y, para los alimentos peruanos, de las Tablas Peruanas de Composición de Alimentos 2017 o de estimados a mano; también son aproximados. Las metas diarias son las DRI de las National Academies (`src/lib/micros.ts`). Los alimentos propios de la familia quedan sin dato (`null`).

**Fotos de platos:** una receta sin foto (por ejemplo, una receta propia) la pide al mostrarse; el servidor la genera una sola vez con el modelo de imágenes de InferHub, la guarda en el bucket público `dish-images` y la anota en la receta (con la service role).

**Catálogo activo:** solo se ofrecen las recetas de los países de `ACTIVE_COUNTRIES` (`src/lib/recipe-catalog.ts`; hoy solo Perú), en Recetas, el calendario, el Chef y los avisos. Las de USA siguen en la base para que las comidas ya agendadas con ellas se sigan viendo. Las recetas propias de la familia se muestran siempre.

## Opinión IA del plan

Botón **"Opinión IA"** (`<PlanReviewButton date={date} />`, `src/components/plan-review/plan-review-button.tsx`): abre un panel donde se elige qué revisar (hoy, mañana, la semana del día que se ve o los próximos 7 días) y, solo al tocar **"Analizar mi plan"**, la IA da su opinión sincera del plan: una **nota de A a E** con su porqué, lo bueno, lo que está mal (con día, comida, persona y cifra), una sección por persona frente a **su** meta (con barras de kcal, macros, verduras y micros), los días con problemas y recomendaciones priorizadas y accionables (con link al día). Después se le pueden hacer **preguntas de seguimiento** (respuesta en vivo). Nada se guarda: la conversación vive en el cliente.

- **La app hace las cuentas, no la IA** (`src/lib/plan-review.ts`, con pruebas): carga las comidas planificadas y hechas del rango (las propuestas van aparte, las canceladas no) con sus ingredientes efectivos (misma prioridad que `loadMealItems`, en pocas consultas), y calcula por día y por persona las kcal de **su porción**, macros frente a `macroTargets`, micros frente a `microTargets`, verdura y fruta (referencia OMS), sodio, comidas faltantes, platos repetidos, frituras, ultraprocesados y aceite por porción. Lo que no tiene dato (por ejemplo `foods.micros_100g` vacío) queda como desconocido, **nunca como 0**. El modelo recibe ese resumen ya calculado y su respuesta (JSON) se valida con zod (`sanitizeReview`).
- **Honestidad:** el prompt pide franqueza sin halagos ni consejos genéricos, cada crítica con su dato, sin diagnósticos ni suplementos, y un aviso de que es orientativo. A un menor (o a quien no se le conoce la edad) **nunca** se le recomienda bajar de peso.
- **Privacidad:** al modelo y al cliente solo llegan datos derivados (kcal y metas de macros/micros, tramo de edad). La dirección de la meta (bajar/mantener/subir) va solo para quien mira y "crecimiento" para los menores; de otro adulto solo sus kcal y unas metas de macros calculadas **sin** su meta. Nunca pesos, estaturas ni metas en kg. Un hijo solo ve su propia sección y comentarios generales de la familia.
- **Costo:** límite por usuario (6 revisiones y 20 preguntas cada 10 min, en memoria de la instancia); sin comidas en el rango no se llama a la IA; sin `INFERHUB_API_KEY` el panel avisa que la IA no está disponible.

## Levantar en local

Requiere Node 22.18+ (o 24; el generador del seed importa TypeScript) y Docker Desktop (para Supabase local).

```bash
npm install
node scripts/setup-env.mjs      # crea .env.local con llaves VAPID y CRON_SECRET
npx supabase start              # levanta Postgres/Auth y aplica migraciones + seed
npx supabase status -o env      # copia ANON_KEY y SERVICE_ROLE_KEY a .env.local
npm run dev
```

En desarrollo la pantalla de login muestra un **Dev login** (email + contraseña de prueba) para no depender de Google. Para probar un hijo: crea la familia con `padre@test.dev`, copia el link de hijos desde "Familia" y ábrelo en otra ventana privada entrando como `hijo@test.dev`.

### Login con Google

1. En [Google Cloud Console](https://console.cloud.google.com/apis/credentials) crea un *OAuth client ID* (tipo Web).
2. *Authorized redirect URI*: `http://127.0.0.1:54321/auth/v1/callback` (local) o `https://<proyecto>.supabase.co/auth/v1/callback` (producción).
3. Local: pon el client ID y secret en `supabase/.env` y reinicia Supabase. Producción: Supabase › Authentication › Providers › Google.

## Probar en iPhone

Las notificaciones push en iPhone requieren **iOS 16.4+**, **HTTPS** y la app **agregada a la pantalla de inicio**. Lo más simple es desplegar (abajo) y abrir la URL en Safari → Compartir → *Agregar a pantalla de inicio*. La cámara (código de barras) también requiere HTTPS.

## Desplegar (Vercel + Supabase)

1. Crea un proyecto en Supabase y aplica el esquema: `npx supabase link --project-ref <ref>` y `npx supabase db push --include-seed`.
2. Configura Google (arriba) y en Authentication › URL Configuration agrega `https://<tu-app>.vercel.app/**` a *Redirect URLs*. **Desactiva el registro por email** (solo se usa Google).
3. Importa el repo en Vercel con las variables de `.env.example`. `vercel.json` programa el cron diario (8:00 hora de Lima).

## Fuentes de datos

- **Productos de supermercados peruanos:** Plaza Vea y Wong (API pública de catálogo VTEX), Tottus (API de búsqueda de su web) y Tambo (páginas de categoría). `node scripts/scrape-pe-stores.mjs` recorre completas las categorías de comida de cada cadena (frutas y verduras, abarrotes, carnes, lácteos, panadería, desayunos, congelados, snacks), asocia cada producto a su alimento genérico, une los productos repetidos (por código de barras o por marca + tamaño + nombre) y guarda en qué cadenas aparece. No guarda precios. Con `--cached --unmatched` lista los productos que aún no tienen alimento, para ampliar `supabase/data/foods.mjs`. Después: `node scripts/build-seed.mjs`.
- **Otros productos de marca y códigos de barras:** [Open Food Facts](https://world.openfoodfacts.org) (datos abiertos, ODbL).
- **Imágenes de alimentos genéricos:** [TheMealDB](https://www.themealdb.com).
- **Vida útil estimada:** por tipo de alimento y lugar de guardado (ambiente, refrigerador, congelador), basada en la guía Food Keeper del USDA y contrastada con extensiones universitarias (Virginia Cooperative Extension, UC Davis Postharvest); las fuentes están en el encabezado de `src/lib/shelf-life.ts`. Tubérculos andinos, aguaymanto, frutas exóticas y quesos frescos peruanos son estimaciones prudentes, y las fechas son orientativas: ante la duda, huele y mira antes de comer.
- **Calorías de los alimentos:** valores aproximados por 100 g (crudo o seco) en `supabase/data/nutrition.mjs`, escritos a mano a partir de [USDA FoodData Central](https://fdc.nal.usda.gov/) y las [Tablas Peruanas de Composición de Alimentos](https://repositorio.ins.gob.pe/items/7dd870ba-42db-449c-bef2-5d67d881383f) (INS/CENAN). Con una llave gratuita de [api.data.gov](https://api.data.gov/signup/), `USDA_API_KEY=… node scripts/verify-nutrition.mjs` los contrasta con USDA (solo es una ayuda: revisa a mano lo marcado). Las recetas cuentan el aceite de freír, el harina y la leche de apanados como lo que se consume, no lo que sobra en el sartén.
- **Recetas:** resumidas con palabras propias; las que tienen receta de referencia la enlazan ([hora.es](https://www.hora.es/platos-peruanos-caseros/), [The Anthony Kitchen](https://www.theanthonykitchen.com/american-dinner-recipes/), BBC Good Food, Tasty).
