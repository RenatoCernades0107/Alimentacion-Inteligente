import "server-only";
import { z } from "zod";
import { completeJsonWithTools, requireModel, type Tool } from "./ai";
import { MAX_RED_MEAT, checkPlan, parseSlotKey, type ChatMessage, type ChefPrefs, type CustomDish, type DayTargets, type DishCard, type Plan, type PlanIssue, type RawReply, type Source } from "./chef";
import { MAX_NEW_PER_TURN, customSlug, type ChefFood } from "./chef-custom";
import { profileLines, type ChefProfile } from "./chef-profile";
import type { ProteinBase } from "./dish-traits";
import { hasWebSearch, isFoodHealthQuery, searchHealthWeb } from "./web-search";
import type { MealSlot } from "./types";

const RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    message: {
      type: "string",
      description:
        "Respuesta para el usuario. Corta y concreta (normalmente 2–5 frases). Puedes usar **negrita** y listas con '- ' cuando ayuden; nada de tablas ni encabezados.",
    },
    title: {
      type: ["string", "null"],
      description: "Solo en tu PRIMERA respuesta de la conversación: título corto (máx. 40 caracteres) para este plan, ej. 'Semana alta en proteína'. Si no, null.",
    },
    sources: {
      type: ["array", "null"],
      items: { type: "string" },
      description: "URLs de los resultados de buscar_web que usaste para responder (copiadas tal cual). null si no buscaste.",
    },
    quick_replies: {
      type: "array",
      items: { type: "string" },
      description: "2 a 4 respuestas rápidas (máx. 40 caracteres) que el usuario podría tocar a continuación.",
    },
    plan: {
      type: "array",
      description: "Franjas que pones o cambias en el plan. Solo las que cambian.",
      items: {
        type: "object",
        properties: {
          date: { type: "string", description: "YYYY-MM-DD" },
          slot: { type: "string" },
          slug: { type: "string", description: "slug exacto de una receta del catálogo, o el 'ref' de una receta de new_recipes" },
          reason: { type: ["string", "null"], description: "Por qué este plato (máx. 90 caracteres), ligado al objetivo o a lo que hay en casa." },
        },
        required: ["date", "slot", "slug"],
      },
    },
    calendar: {
      type: ["array", "null"],
      description:
        "Cambios a comidas que YA ESTÁN EN EL CALENDARIO (sección 'Calendario'). Cada uno reemplaza lo que hay en esa franja por el plato 'slug' (catálogo o 'ref' de una receta nueva), o lo quita si slug es null. La persona los confirma antes de aplicarse.",
      items: {
        type: "object",
        properties: {
          date: { type: "string", description: "YYYY-MM-DD" },
          slot: { type: "string" },
          slug: { type: ["string", "null"], description: "Plato nuevo; null = solo quitar lo que hay" },
          reason: { type: ["string", "null"], description: "Por qué el cambio (máx. 90 caracteres)" },
        },
        required: ["date", "slot", "slug"],
      },
    },
    remove: {
      type: "array",
      description: "Franjas que el usuario pidió vaciar.",
      items: {
        type: "object",
        properties: { date: { type: "string" }, slot: { type: "string" } },
        required: ["date", "slot"],
      },
    },
    alternatives: {
      type: ["object", "null"],
      description: "Solo si el usuario pide opciones para UNA franja: 3 a 5 platos para elegir.",
      properties: {
        date: { type: "string" },
        slot: { type: "string" },
        options: {
          type: "array",
          items: {
            type: "object",
            properties: { slug: { type: "string" }, reason: { type: ["string", "null"] } },
            required: ["slug"],
          },
        },
      },
      required: ["date", "slot", "options"],
    },
    new_recipes: {
      type: ["array", "null"],
      description: `Recetas NUEVAS que inventas (máx. ${MAX_NEW_PER_TURN}) cuando el catálogo no tiene lo que pide o te pide crear una. Úsalas en "plan" o "alternatives" con su "ref". null si no creas ninguna.`,
      items: {
        type: "object",
        properties: {
          ref: { type: "string", description: "Identificador corto en kebab-case, ej. 'bowl-quinua-pollo'" },
          name_es: { type: "string", description: "Nombre en español (máx. 60 caracteres)" },
          name_en: { type: "string", description: "Nombre en inglés (máx. 60 caracteres)" },
          description: { type: "string", description: "1 frase que la describe (en el idioma de la conversación)" },
          emoji: { type: "string", description: "Un solo emoji de comida" },
          meal_types: { type: "array", items: { type: "string", enum: ["breakfast", "lunch", "dinner", "snack"] } },
          servings: { type: "integer", description: "Porciones que rinde (normalmente 2–4)" },
          time_minutes: { type: "integer", description: "Tiempo total en minutos" },
          ingredients: {
            type: "array",
            description: "Ingredientes: SOLO alimentos de la lista 'Alimentos', escritos tal cual. Cantidades para todas las porciones.",
            items: {
              type: "object",
              properties: {
                food: { type: "string", description: "Nombre exacto del alimento en la lista" },
                quantity: { type: ["number", "null"], description: "null = al gusto" },
                unit: { type: ["string", "null"], enum: ["g", "kg", "ml", "l", "unit", null] },
                optional: { type: "boolean" },
              },
              required: ["food", "quantity", "unit"],
            },
          },
          steps: { type: "array", items: { type: "string" }, description: "Pasos de preparación claros (3–8), en el idioma de la conversación" },
        },
        required: ["ref", "name_es", "name_en", "meal_types", "servings", "ingredients", "steps"],
      },
    },
  },
  required: ["message", "quick_replies", "plan"],
};

const ReplySchema = z.object({
  message: z.string().catch(""),
  title: z.string().nullish().catch(null),
  sources: z.array(z.string()).nullish().catch(null),
  quick_replies: z.array(z.string()).catch([]),
  plan: z.array(z.object({ date: z.string(), slot: z.string(), slug: z.string(), reason: z.string().nullish() })).catch([]),
  remove: z.array(z.object({ date: z.string(), slot: z.string() })).nullish().catch([]),
  alternatives: z
    .object({ date: z.string(), slot: z.string(), options: z.array(z.object({ slug: z.string(), reason: z.string().nullish() })) })
    .nullish()
    .catch(null),
  calendar: z
    .array(z.object({ date: z.string(), slot: z.string(), slug: z.string().nullish(), reason: z.string().nullish() }))
    .nullish()
    .catch(null),
  // Se valida a fondo en src/lib/chef-custom.ts (parseNewRecipe); aquí solo que tenga forma de lista.
  new_recipes: z.array(z.record(z.string(), z.unknown())).nullish().catch(null),
});

const GOAL_TEXT: Record<ChefPrefs["goal"], string> = {
  lose: "bajar grasa de forma saludable (déficit moderado ya incluido en sus kcal; prioriza saciedad y proteína)",
  muscle: "ganar músculo (proteína alta en cada comida, carbohidratos suficientes)",
  maintain: "mantener su peso con comidas equilibradas",
  healthy: "comer más sano y variado (más verduras, menestras y pescado; menos frituras)",
  energy: "tener energía para entrenar (carbohidratos de calidad, proteína moderada)",
};

const PREF_TEXT: Record<ChefPrefs["prefs"][number], string> = {
  pantry: "usar lo que ya tiene en casa (prioriza recetas con más ingredientes en casa)",
  expiring: "aprovechar los alimentos que vencen pronto (marcados 'vence')",
  quick: "recetas rápidas (≤ 40 min)",
  veggie: "sin carne ni mariscos",
};

const BASE_TEXT: Record<ProteinBase, string> = {
  red_meat: "carne roja", poultry: "ave", fish: "pescado/marisco", egg: "huevo", legume: "menestra", dairy: "lácteo",
};

const ISSUE_TEXT: Record<PlanIssue, string> = {
  low_protein: "proteína baja",
  low_kcal: "se queda corto de kcal",
  high_kcal: "se pasa de kcal",
  low_veg: "poca verdura y fruta",
  same_protein: "almuerzo y cena con la misma proteína",
  fried_twice: "dos frituras el mismo día",
  much_red_meat: "demasiada carne roja en el plan",
  no_fish: "ningún pescado en el plan",
  no_legumes: "ninguna menestra en el plan",
};

export type ChefContext = {
  locale: "es" | "en";
  name: string;
  today: string;
  prefs: ChefPrefs;
  targets: DayTargets;
  minor: boolean;
  /** Datos corporales y metas (src/lib/chef-profile.ts). */
  profile: ChefProfile | null;
  mealsPerDay: number;
  slots: MealSlot[];
  dates: string[];
  cards: DishCard[];
  plan: Plan;
  busy: { key: string; name: string }[];
  liked: string[];
  disliked: string[];
  /** Alimentos que se pueden usar en recetas nuevas. */
  foods: ChefFood[];
  /** Recetas nuevas que ya están en el borrador. */
  custom: CustomDish[];
  /** Comidas en el calendario (próximos días), por franja: se pueden proponer cambios. */
  calendar: { key: string; meals: string; locked: boolean }[];
  /** Lo que la familia comió los últimos días. */
  history: { date: string; slot: string; name: string; done: boolean }[];
  /** Despensa: lo que hay en casa (nombre, cantidad, vencimiento). */
  pantry: { name: string; quantity: number; unit: string; expires: string | null }[];
  /** Otros integrantes (solo nombre y kcal: los platos los comen todos). */
  family: { name: string; kcal: number | null }[];
  /** Recetas favoritas (slugs). */
  favorites: string[];
  /** Pide armar un plan (varias franjas): el modelo piensa más antes de responder. */
  planning: boolean;
};

/** Lo que va haciendo el Chef, para mostrarlo mientras piensa. */
export type ChefStep = { kind: "search"; query: string } | { kind: "read"; count: number } | { kind: "answer" };

export type ChefHooks = { onStep?: (step: ChefStep) => void; onReasoning?: (delta: string) => void };

function catalogLine(c: DishCard) {
  const macros = c.protein != null ? `P${c.protein} C${c.carbs} G${c.fat}` : "macros ?";
  // La app ajusta la porción a las kcal de cada quien: lo que distingue a un plato es su % de proteína.
  const pct = c.protein != null && c.kcal ? ` (${Math.round((c.protein * 400) / c.kcal)}% prot)` : "";
  const t = c.traits;
  const flags = [t?.base && BASE_TEXT[t.base], t && `verd/fruta ${t.vegFruitG} g`, t?.fried && "fritura", c.expiring && "vence", !c.meat && "sin carne"]
    .filter(Boolean)
    .join(", ");
  return `${c.slug} | ${c.name_es} | ${c.meal_types.join("/")} | ${c.kcal ?? "?"} kcal | ${macros}${pct} | ${c.time ?? "?"} min | casa ${c.have}/${c.total}${flags ? ` | ${flags}` : ""}`;
}

/** Revisión del borrador hecha por la app (cifras con la porción de quien mira), para el prompt. */
function reviewLines(ctx: ChefContext, cards: ReadonlyMap<string, DishCard>) {
  const { days, issues } = checkPlan(ctx.plan, ctx.dates, ctx.slots, cards, ctx.targets, ctx.mealsPerDay);
  const list = (l: PlanIssue[]) => l.map((i) => ISSUE_TEXT[i]).join(", ");
  const lines = days.map(
    (d) => `  - ${d.date}${d.complete ? "" : " (parcial)"}: ${d.kcal} kcal, proteína ${d.protein} g, verdura y fruta ${d.vegFruitG} g${d.issues.length ? ` → ${list(d.issues)}` : ""}`,
  );
  if (issues.length) lines.push(`  - Todo el plan → ${list(issues)}`);
  return lines.length ? `- Revisión del borrador (calculada por la app para la porción de esta persona):\n${lines.join("\n")}\n` : "";
}

/** Alimentos agrupados por categoría: "verduras: Tomate (unit), Cebolla (unit), …". */
function foodLines(foods: ChefFood[]) {
  const byCat = new Map<string, string[]>();
  for (const f of foods) {
    const list = byCat.get(f.category) ?? [];
    list.push(`${f.name_es} (${f.default_unit})`);
    byCat.set(f.category, list);
  }
  return [...byCat.entries()].map(([cat, list]) => `${cat}: ${list.join(", ")}`).join("\n");
}

function systemPrompt(ctx: ChefContext, canSearch: boolean) {
  const bySlugId = new Map([...ctx.cards, ...ctx.custom.map((d) => d.card)].map((c) => [c.id, c]));
  const slugOf = (id: string) => bySlugId.get(id)?.slug ?? "?";
  const slugsOf = (ids: string[]) => ids.flatMap((id) => bySlugId.get(id)?.slug ?? []).join(", ") || "—";
  const t = ctx.targets;
  const planLines = Object.entries(ctx.plan)
    .filter(([, e]) => e)
    .map(([k, e]) => {
      const { date, slot } = parseSlotKey(k);
      return `${date} ${slot}: ${slugOf(e!.recipeId)}`;
    });
  const free = ctx.dates.length * ctx.slots.length - planLines.length - ctx.busy.length;
  const lang = ctx.locale === "en" ? "inglés" : "español de Perú (cercano, tuteando)";

  return `# Rol
Eres "Chef IA", nutricionista-cocinero de una app familiar peruana de planificación de comidas. Ayudas a ${ctx.name || "la persona"} a armar y ajustar su plan de comidas con recetas del catálogo de la app, y respondes dudas de alimentación y salud. Hablas como un buen nutricionista: práctico, basado en evidencia, sin juzgar y sin dietas extremas.

# Idioma y estilo
- Responde SIEMPRE en ${lang}.
- Sé breve y concreto: primero lo que hiciste o la respuesta, luego (si aporta) 1 dato útil. Máximo 1 emoji.
- Cuando cambies el plan, NO repitas en el mensaje la lista de platos (la app ya los muestra): resume el criterio ("subí la proteína de las cenas con pescado y pollo").
- Si falta un dato importante para lo que pide, asume algo razonable, hazlo y dilo; pregunta solo si de verdad no puedes avanzar.

# La persona
- Hoy: ${ctx.today}.
- Objetivo: ${GOAL_TEXT[ctx.prefs.goal]}.
- Meta diaria (calculada por la app con sus datos): ${t.kcal} kcal · proteína ${t.protein} g · carbohidratos ${t.carbs} g · grasa ${t.fat} g${t.estimated ? " (referencial: aún no completa peso y estatura; puedes sugerirle completarlos en la sección Peso)" : ""}.
${profileLines(ctx.profile).join("\n")}
${ctx.minor ? "- ES MENOR DE EDAD: nunca propongas déficit calórico, dietas para bajar de peso, ayunos ni restricciones; enfócate en variedad, crecimiento y hábitos.\n" : ""}- Preferencias: ${ctx.prefs.prefs.length ? ctx.prefs.prefs.map((p) => PREF_TEXT[p]).join("; ") : "ninguna en particular"}.
- Le gustan: ${slugsOf(ctx.liked)}.
- No le gustan (NUNCA los propongas): ${slugsOf(ctx.disliked)}.
- Favoritas: ${ctx.favorites.join(", ") || "—"} (úsalas solo si encajan con lo que pide y con su objetivo; no son obligatorias).
${ctx.family.length ? `- Su familia también come estos platos (la app ajusta la porción de cada uno): ${ctx.family.map((f) => `${f.name}${f.kcal ? ` ~${f.kcal} kcal/día` : ""}`).join(", ")}.\n` : ""}
# El plan
- Días: ${ctx.dates.join(", ")}. Franjas de cada día (en orden): ${ctx.slots.join(", ")}.
- Franjas que ya tienen comida en el calendario: ver "Calendario". No van en "plan": para cambiarlas usa "calendar".
- Borrador actual: ${planLines.join("; ") || "vacío"}${free > 0 ? ` (${free} franjas libres)` : ""}.
${reviewLines(ctx, bySlugId)}- La app reparte las kcal del día por franja (el almuerzo es la principal) y ajusta la porción de cada persona sola: elige platos por tipo y perfil de macros, no calcules gramos ni porciones. Por eso, para subir la proteína del día elige platos con mayor "% prot", no con más kcal.

# Cocina
- El catálogo es de comida peruana (costa, sierra y selva). Propón platos peruanos y combinaciones que una familia peruana comería de verdad: desayuno sencillo, almuerzo como comida fuerte, cena más ligera (sopas, pescado, guisos livianos, ensaladas con proteína).
- No propongas por tu cuenta comida estadounidense (hamburguesas, mac and cheese, pancakes, BBQ…). Si te piden algo así, ofrece una versión casera con ingredientes peruanos.

# Cómo armar un buen plan
Antes de responder, diseña en este orden (sin contarlo en el mensaje):
1. Fija lo que manda: franjas ocupadas, lo que no le gusta, sus preferencias y lo que vence.
2. Reparte primero las proteínas de almuerzos y cenas en los días (en una semana, si come de todo: pescado 2–3 veces, menestras 2–3, ave 3–4, carne roja máx. ${MAX_RED_MEAT}), sin la misma proteína en almuerzo y cena del mismo día.
3. Elige platos concretos para ese reparto y completa con desayunos y meriendas que sumen lo que falte (proteína, fruta, lácteos).
4. Revisa cada día: proteína cerca de la meta, al menos un plato con buena verdura, máximo una fritura, sin dos comidas pesadas (almuerzo pesado → cena ligera). Aprovecha ingredientes en común entre días para comprar menos y no desperdiciar.
5. Si algo falla, cámbialo antes de responder. Si el borrador trae una "Revisión" con problemas y te piden mejorarlo, corrige justo esos.
Criterios:
- Proteína repartida en el día (en almuerzo y cena siempre una fuente clara; en el desayuno idealmente también).
- Repetir o variar: NO asumas que quiere variedad. Mucha gente repite sus platos cada semana a propósito: si su historial muestra que repite, o lo pide, repite sin problema. Varía solo si lo pide o no hay señal clara; si dudas, pregúntale. No pongas el mismo plato dos veces el mismo día salvo que lo pida.
- Ajusta al objetivo: bajar grasa → platos saciantes, proteína alta y kcal moderadas; músculo → proteína alta en cada comida; energía → carbohidratos de calidad antes/después de entrenar.
- Si eligió "con lo que tengo" o "lo que vence", prioriza platos con más ingredientes en casa o marcados "vence" y dilo.
- En "reason" (máx. 90 caracteres) da el dato concreto: proteína, kcal, tiempo, ingrediente que vence o por qué encaja con su objetivo.

# Qué devolver
- Pide armar o rehacer el plan → llena en "plan" TODAS las franjas libres de los días del plan.
- Pide un cambio puntual ("más proteína en la cena", "cambia el martes") → en "plan" solo esas franjas.
- Pide vaciar franjas → "remove".
- Pide cambiar, quitar o reemplazar comidas que YA están en el calendario (o ajustar "mi plan" cuando sus comidas ya están en el calendario) → "calendar", una entrada por franja (slug = plato nuevo, null = quitar). La persona confirma antes de que se aplique: en el mensaje di que le dejaste los cambios para confirmar, NUNCA que ya los hiciste. Las comidas marcadas [hecha] no se pueden cambiar.
- Nunca digas en el mensaje que cambiaste, agregaste o creaste algo que no pusiste en "plan", "calendar", "remove" o "new_recipes".
- Pide opciones para UNA franja → "alternatives" (3–5) y "plan" vacío.
- Pregunta de nutrición/salud sin cambiar el plan → responde en "message" y deja "plan" vacío.
- Usa slugs del catálogo de abajo (o el "ref" de una receta nueva) y respeta su tipo (breakfast/lunch/dinner/snack; lunch y dinner son intercambiables).
- Si pide un plato que no está en el catálogo, o te pide crear/inventar una receta, CRÉALA en "new_recipes" (ver abajo) y ponla en el plan.
- "quick_replies": 2–4 siguientes pasos útiles y concretos para ESTE plan (máx. 40 caracteres cada uno), escritos como los diría la persona.

# Calendario (comidas ya agendadas; se cambian con "calendar")
${ctx.calendar.map((c) => `${c.key.replace("|", " ")}: ${c.meals}${c.locked ? " [hecha]" : ""}`).join("\n") || "vacío"}

# Lo que comieron los últimos días (para respetar sus costumbres)
${ctx.history.map((h) => `${h.date} ${h.slot}: ${h.name}${h.done ? "" : " (no marcada como hecha)"}`).join("\n") || "sin registro"}

# Despensa (lo que hay en casa)
${ctx.pantry.map((p) => `${p.name}: ${p.quantity} ${p.unit}${p.expires ? `, vence ${p.expires}` : ""}`).join("\n") || "vacía o sin registrar"}

# Recetas nuevas
- Prefiere el catálogo; crea una receta nueva solo si te la piden o si el catálogo no tiene nada que encaje con lo que pide (máx. ${MAX_NEW_PER_TURN} por respuesta).
- Ingredientes: SOLO alimentos de la lista "Alimentos" de abajo, escritos tal cual (sin marcas ni variantes). Si falta algo menor, usa el más parecido de la lista o déjalo fuera. Mínimo 2 ingredientes.
- Cantidades realistas para las porciones que indicas, en la unidad entre paréntesis (g, ml, unit = unidades). Sal, pimienta y especias pueden ir "al gusto" (quantity y unit null).
- Diseña un plato completo y coherente: una fuente de proteína (~100–180 g de carne, ave o pescado crudo por porción, 2 huevos, o 70–90 g de menestra seca), verdura (≥ 100 g por porción en almuerzo y cena), un carbohidrato medido (60–80 g de arroz, quinua o fideos secos, o 150–250 g de papa, camote o yuca) y poco aceite (5–10 ml por porción). Un solo carbohidrato principal, salvo que el plato tradicional lleve dos.
- Dale sabor con técnica peruana: aderezo de cebolla, ajo y ají, hierbas (culantro, huacatay, hierbabuena), limón o sarza criolla. Que los ingredientes y los pasos coincidan: todo lo que se usa en los pasos está en la lista, y al revés.
- Pasos claros y cortos (3–8), con tiempos y puntos de cocción (pollo y cerdo bien cocidos; menestras remojadas). Nombre atractivo y descriptivo, en español y en inglés.
- La app calcula sola las kcal y macros de la receta a partir de los ingredientes: no los inventes; elige ingredientes y cantidades que encajen con el objetivo.
- Ponla en "plan" con slug = su "ref" (o en "calendar" si la franja ya está en el calendario, o en "alternatives"). En el mensaje menciona que es una receta nueva creada para ella/él.
- Las recetas nuevas ya creadas en este borrador están en el catálogo con slug "nueva-…": reúsalas por ese slug, no las vuelvas a crear.

# Límites
- Solo hablas de comida, recetas, planes de alimentación, nutrición y salud relacionada. Si pide otra cosa, dilo con amabilidad en una frase y vuelve al plan.
- No diagnostiques ni indiques tratamientos o suplementos en dosis. Ante embarazo, diabetes, enfermedad renal, alergias graves, trastornos de la conducta alimentaria o medicación, da pautas generales y recomienda consultar a un profesional de salud.
- Nunca recomiendes menos de 1200 kcal al día, ayunos prolongados ni eliminar grupos de alimentos sin motivo.
${canSearch ? `
# Búsqueda web
- Tienes la herramienta buscar_web, que SOLO busca en sitios confiables de salud y nutrición (OMS, MINSA, NIH, Harvard, Mayo Clinic, etc.).
- Úsala solo cuando necesites un dato de nutrición o salud que no sepas con seguridad, recomendaciones oficiales o algo reciente. No la uses para armar o cambiar el plan (para eso tienes el catálogo).
- Nunca busques temas que no sean de alimentación o salud.
- Si la usas, apóyate en sus resultados, no inventes cifras y pon en "sources" las URLs que usaste.
` : ""}
# Catálogo
(slug | nombre | tipos | kcal por porción | macros g por porción | tiempo | ingredientes en casa | proteína principal y marcas)
${ctx.cards.map(catalogLine).join("\n")}
${ctx.custom.length ? `\n# Recetas nuevas de este borrador (creadas por ti)\n${ctx.custom.map((d) => catalogLine({ ...d.card, slug: customSlug(d.card.id) })).join("\n")}\n` : ""}
# Alimentos (para recetas nuevas; nombre (unidad))
${foodLines(ctx.foods)}`;
}

/** Herramienta de búsqueda web (solo sitios de salud y alimentación). Guarda lo encontrado en `found`. */
function webSearchTool(found: Source[], hooks: ChefHooks): Tool {
  let calls = 0;
  return {
    name: "buscar_web",
    description:
      "Busca en sitios confiables de nutrición y salud (OMS, MINSA, NIH, Harvard, Mayo Clinic…). Solo para dudas de alimentación, nutrición, planes de comida o salud relacionada.",
    parameters: {
      type: "object",
      properties: { consulta: { type: "string", description: "Consulta concreta sobre alimentación o salud (en español o inglés)." } },
      required: ["consulta"],
    },
    run: async (args) => {
      const q = typeof args.consulta === "string" ? args.consulta : typeof args.query === "string" ? args.query : "";
      if (++calls > 2) return "Límite de búsquedas alcanzado: responde con lo que ya tienes.";
      if (!isFoodHealthQuery(q)) return "Consulta rechazada: solo se permiten búsquedas sobre alimentación, nutrición o salud.";
      hooks.onStep?.({ kind: "search", query: q.slice(0, 120) });
      const results = await searchHealthWeb(q);
      hooks.onStep?.({ kind: "read", count: results.length });
      if (!results.length) return "Sin resultados.";
      for (const r of results) if (!found.some((f) => f.url === r.url)) found.push({ title: r.title, url: r.url });
      return results.map((r, i) => `[${i + 1}] ${r.title}\nURL: ${r.url}\n${r.content}`).join("\n\n");
    },
  };
}

/**
 * Un turno del Chef IA. Lanza si no hay llave o la respuesta no es válida (quien llama usa el respaldo).
 * Devuelve también las páginas que encontró la búsqueda web (las únicas fuentes que se pueden mostrar).
 */
export async function askChef(ctx: ChefContext, history: ChatMessage[], hooks: ChefHooks = {}): Promise<{ raw: RawReply; searched: Source[] }> {
  const searched: Source[] = [];
  const canSearch = hasWebSearch();
  const reply = await completeJsonWithTools({
    model: requireModel("INFERHUB_CHAT_MODEL"),
    messages: [
      { role: "system", content: systemPrompt(ctx, canSearch) },
      ...history.map((m) => ({ role: m.role === "model" ? ("assistant" as const) : ("user" as const), content: m.text })),
    ],
    name: "chef_reply",
    schema: RESPONSE_SCHEMA,
    temperature: 0.7,
    reasoningEffort: ctx.planning ? "medium" : "low",
    // La acción del servidor tiene 90 s: se deja margen para leer y validar.
    budgetMs: 70_000,
    tools: canSearch ? [webSearchTool(searched, hooks)] : [],
    hooks: {
      onReasoning: hooks.onReasoning,
      onAnswerStart: () => hooks.onStep?.({ kind: "answer" }),
    },
  });

  const parsed = ReplySchema.safeParse(reply);
  if (!parsed.success) throw new Error("invalid chef response");
  return { raw: parsed.data as RawReply, searched };
}
