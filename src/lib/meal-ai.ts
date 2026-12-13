/**
 * Recomendación de la IA para los ingredientes de una comida: prompt, esquema JSON y validación de la
 * respuesta. Funciones puras (sin Supabase ni el cliente de la IA) para poder probarlas; la acción está en
 * src/app/actions/meal-ai.ts.
 *
 * Al modelo solo le llegan datos derivados: rango de edad, sexo, dirección de la meta (bajar / mantener /
 * subir) y las metas de esta comida. Nunca nombres, pesos ni metas en kg.
 */
import { z } from "zod";
import { MICROS, type MicroKey } from "./micros";
import type { Macros } from "./nutrition";
import { clampQuantity, clampSuggested, dishTotals, roundQuantity, scaleTotals, type EditorFood, type EditorRow, type MealSuggestion, type ViewerTargets } from "./meal-editor";
import type { Unit } from "./types";

/** Integrante tal como lo ve el modelo (anónimo). */
export type AiMember = {
  self: boolean;
  ageBand: string;
  sex: "female" | "male" | null;
  goal: "lose" | "maintain" | "gain";
  targets: ViewerTargets;
  /** Porciones estándar que come con el plato actual; null sin datos. */
  portion: number | null;
};

export type MealAiContext = {
  locale: "es" | "en";
  mealName: string;
  slot: string;
  /** Porciones estándar que rinde el plato (receta × escala). */
  servings: number;
  /** Parte del día que le toca a la comida. */
  share: number;
  rows: EditorRow[];
  candidates: EditorFood[];
  members: AiMember[];
};

export const MAX_ADDITIONS = 3;
export const MAX_REMOVALS = 3;
const MAX_REASON = 28;
const MAX_SUMMARY = 320;

/** Micros que se le muestran al modelo (los más relevantes para ajustar un plato). */
const AI_MICROS: MicroKey[] = ["fiber", "iron", "calcium", "vit_c", "vit_a", "potassium", "folate", "sodium"];

export const MEAL_AI_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "adjustments", "removals", "additions"],
  properties: {
    summary: {
      type: "string",
      description: "1–2 frases honestas para la familia: qué mejora y por qué. Si el plato ya está bien, dilo y no cambies casi nada.",
    },
    adjustments: {
      type: "array",
      description: "Cambios de cantidad de ingredientes actuales. Solo los que valgan la pena (máx. 6).",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["item", "quantity", "reason"],
        properties: {
          item: { type: "string", description: "Clave del ingrediente, ej. 'i2'." },
          quantity: { type: "number", description: "Nueva cantidad para TODO el plato, en la MISMA unidad del ingrediente." },
          reason: { type: "string", description: "Motivo muy corto (máx. 3 palabras), ej. '+proteína', '−carbos', '−sodio'." },
        },
      },
    },
    removals: {
      type: "array",
      description: `Ingredientes que conviene quitar (máx. ${MAX_REMOVALS}). Casi nunca: solo si sobran de verdad.`,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["item", "reason"],
        properties: { item: { type: "string" }, reason: { type: "string" } },
      },
    },
    additions: {
      type: "array",
      description: `Alimentos a añadir (máx. ${MAX_ADDITIONS}), SOLO de la lista de candidatos, que encajen con el plato.`,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["candidate", "quantity", "unit", "reason"],
        properties: {
          candidate: { type: "string", description: "Clave del candidato, ej. 'c14'." },
          quantity: { type: "number", description: "Cantidad para TODO el plato." },
          unit: { type: "string", enum: ["g", "ml", "unit"] },
          reason: { type: "string", description: "Motivo muy corto, ej. '+hierro y fibra'." },
        },
      },
    },
  },
} as const;

export const MealAiReply = z.object({
  summary: z.string().catch(""),
  adjustments: z.array(z.object({ item: z.string(), quantity: z.coerce.number(), reason: z.string().catch("") })).catch([]),
  removals: z.array(z.object({ item: z.string(), reason: z.string().catch("") })).catch([]),
  additions: z
    .array(z.object({ candidate: z.string(), quantity: z.coerce.number(), unit: z.string(), reason: z.string().catch("") }))
    .catch([]),
});
export type MealAiReply = z.infer<typeof MealAiReply>;

const r1 = (n: number) => Math.round(n * 10) / 10;
const name = (f: EditorFood, locale: string) => (locale === "en" ? f.name_en || f.name_es : f.name_es);
const GOAL = { lose: "bajar de peso", maintain: "mantener", gain: "subir de peso" } as const;

const fmtMacros = (m: Macros) => `P ${Math.round(m.protein)} g · C ${Math.round(m.carbs)} g · G ${Math.round(m.fat)} g`;

/** Rango de edad (para el modelo; nunca la fecha de nacimiento). */
export function ageBandLabel(years: number | null): string {
  if (years == null) return "edad desconocida";
  if (years < 1) return "menor de 1 año";
  if (years <= 3) return "1–3 años";
  if (years <= 8) return "4–8 años";
  if (years <= 13) return "9–13 años";
  if (years <= 18) return "14–18 años";
  if (years <= 50) return "adulto 19–50";
  if (years <= 70) return "adulto 51–70";
  return "mayor de 70";
}

function microLine(get: (k: MicroKey) => number | undefined) {
  return AI_MICROS.map((k) => {
    const v = get(k);
    const unit = MICROS.find((m) => m.key === k)!.unit;
    return v == null ? null : `${k} ${r1(v)} ${unit}`;
  })
    .filter(Boolean)
    .join(", ");
}

/** Mensajes para el modelo. */
export function buildMealAiMessages(ctx: MealAiContext): { system: string; user: string } {
  const total = dishTotals(ctx.rows);
  const per = scaleTotals(total, 1 / Math.max(1, ctx.servings));
  const lang = ctx.locale === "en" ? "English" : "español";

  const system = [
    "Eres un nutricionista práctico que ajusta las cantidades de un plato casero para una familia.",
    "El plato se cocina UNA vez para toda la familia y cada integrante come su número de porciones estándar (según sus kcal).",
    "Objetivo: que una porción estándar se acerque al perfil que necesitan (proteína, carbohidratos, grasa, fibra y micronutrientes),",
    "sin desnaturalizar el plato (sigue siendo el mismo plato, en cantidades realistas de cocina) y sin dejar a nadie con hambre.",
    "Prioriza a quien tiene metas más exigentes solo si no perjudica a los demás; a los menores nunca se les pone déficit.",
    "Sé honesto: si faltan datos o el plato ya está bien, dilo y sugiere poco o nada. No inventes beneficios.",
    "Las cantidades son para TODO el plato. Usa la misma unidad del ingrediente. Los añadidos solo de la lista de candidatos.",
    `Escribe summary y reason en ${lang}. reason máx. 3 palabras (ej. '+proteína', '−carbos').`,
  ].join("\n");

  const items = ctx.rows
    .filter((r) => !r.removed)
    .map((r, i) => {
      const f = r.food;
      const qty = r.quantity != null ? `${r.quantity} ${r.unit}` : "al gusto";
      const per100 = f.kcal_100g != null ? `${f.kcal_100g} kcal, P ${f.protein_100g ?? "?"} C ${f.carbs_100g ?? "?"} G ${f.fat_100g ?? "?"}` : "sin datos";
      const mic = f.micros_100g ? microLine((k) => f.micros_100g?.[k]) : "";
      const unitG = r.unit === "unit" && f.g_per_unit ? ` (1 unidad ≈ ${f.g_per_unit} g)` : "";
      return `i${i + 1}: ${name(f, "es")} — ${qty}${unitG}${r.optional ? " (opcional)" : ""} · por 100 g: ${per100}${mic ? ` · ${mic}` : ""}`;
    });

  const members = ctx.members.map((m, i) => {
    const t = m.targets;
    const parts = [
      `Persona ${i + 1}${m.self ? " (quien pregunta)" : ""}: ${m.ageBand}, ${m.sex === "female" ? "mujer" : m.sex === "male" ? "hombre" : "sexo sin dato"}, meta: ${GOAL[m.goal]}`,
      t.mealKcal != null ? `meta de esta comida ${t.mealKcal} kcal` : "sin meta de kcal",
      t.mealMacros ? fmtMacros(t.mealMacros) : null,
      t.dailyMicros ? `micros para esta comida: ${microLine((k) => t.dailyMicros![k] * ctx.share)}` : null,
      m.portion != null ? `come ${m.portion} porciones` : null,
    ];
    return parts.filter(Boolean).join(" · ");
  });

  const candidates = ctx.candidates.map((f, i) => {
    const macros = f.kcal_100g != null ? ` (${f.kcal_100g} kcal, P ${f.protein_100g ?? "?"} C ${f.carbs_100g ?? "?"} G ${f.fat_100g ?? "?"})` : "";
    return `c${i + 1}: ${name(f, "es")}${macros}${f.g_per_unit ? ` [1 unidad ≈ ${f.g_per_unit} g]` : ""}`;
  });

  const user = [
    `Plato: ${ctx.mealName} (${ctx.slot}). Rinde ${r1(ctx.servings)} porciones estándar. Esta comida es el ${Math.round(ctx.share * 100)} % de las kcal del día.`,
    "",
    "Ingredientes (todo el plato):",
    ...items,
    "",
    `Una porción estándar hoy: ${Math.round(per.kcal)} kcal${total.kcalComplete ? "" : " (mínimo: faltan datos)"} · ${fmtMacros(per)}` +
      (Object.keys(per.micros).length ? ` · ${microLine((k) => per.micros[k])}` : " · micros sin datos") +
      (total.microsMissing ? ` (faltan micros de ${total.microsMissing} ingredientes)` : ""),
    "",
    "Familia:",
    ...(members.length ? members : ["(sin datos de la familia: usa criterios generales de un plato equilibrado)"]),
    "",
    "Candidatos para añadir:",
    ...candidates,
  ].join("\n");

  return { system, user };
}

const reasonOf = (s: string) => {
  const t = s.trim().replace(/\s+/g, " ");
  return t.length > MAX_REASON ? `${t.slice(0, MAX_REASON - 1)}…` : t;
};

/** Tope de un añadido para todo el plato: lo razonable para las porciones que rinde. */
function additionCap(unit: Unit, servings: number) {
  if (unit === "unit") return Math.max(1, 2 * servings);
  return Math.max(150, 120 * servings);
}

/**
 * Pasa la respuesta del modelo a sugerencias aplicables: solo claves conocidas, cantidades acotadas y
 * redondeadas, sin cambios nulos, sin duplicados y añadidos solo de la lista de candidatos.
 */
export function normalizeMealAiReply(reply: MealAiReply, ctx: MealAiContext): MealSuggestion {
  const active = ctx.rows.filter((r) => !r.removed);
  const byItem = new Map(active.map((r, i) => [`i${i + 1}`, r]));
  const byCandidate = new Map(ctx.candidates.map((f, i) => [`c${i + 1}`, f]));
  const present = new Set(active.map((r) => r.food_id));

  const removals: MealSuggestion["removals"] = [];
  for (const r of reply.removals) {
    const row = byItem.get(r.item.trim());
    if (!row || removals.some((x) => x.food_id === row.food_id)) continue;
    // Nunca dejar el plato vacío.
    if (removals.length >= MAX_REMOVALS || removals.length + 1 >= active.length) break;
    removals.push({ food_id: row.food_id, reason: reasonOf(r.reason) });
  }
  const removed = new Set(removals.map((r) => r.food_id));

  const adjustments: MealSuggestion["adjustments"] = [];
  for (const a of reply.adjustments) {
    const row = byItem.get(a.item.trim());
    if (!row || removed.has(row.food_id) || adjustments.some((x) => x.food_id === row.food_id)) continue;
    if (!Number.isFinite(a.quantity) || a.quantity <= 0) continue;
    const quantity = clampSuggested(row.quantity, a.quantity, row.unit);
    if (row.quantity != null && Math.abs(quantity - row.quantity) < 1e-9) continue;
    adjustments.push({ food_id: row.food_id, quantity, unit: row.unit, reason: reasonOf(a.reason) });
  }

  const additions: MealSuggestion["additions"] = [];
  for (const a of reply.additions) {
    if (additions.length >= MAX_ADDITIONS) break;
    const food = byCandidate.get(a.candidate.trim());
    if (!food || present.has(food.id) || additions.some((x) => x.food.id === food.id)) continue;
    const unit = (["g", "ml", "unit"] as const).find((u) => u === a.unit);
    if (!unit || (unit === "unit" && !food.g_per_unit)) continue;
    if (!Number.isFinite(a.quantity) || a.quantity <= 0) continue;
    const capped = Math.min(a.quantity, additionCap(unit, ctx.servings));
    const quantity = +clampQuantity(roundQuantity(clampQuantity(capped, unit), unit), unit).toFixed(3);
    additions.push({ food, quantity, unit, reason: reasonOf(a.reason) });
  }

  const summary = reply.summary.trim().replace(/\s+/g, " ");
  return {
    summary: summary.length > MAX_SUMMARY ? `${summary.slice(0, MAX_SUMMARY - 1)}…` : summary,
    adjustments: adjustments.slice(0, 8),
    removals,
    additions,
  };
}
