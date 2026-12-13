import "server-only";
import OpenAI from "openai";
import type { SupabaseClient } from "@supabase/supabase-js";
import { completeJson, getClient, requireModel } from "@/lib/ai";
import { todayIn } from "@/lib/dates";
import { slotsFor } from "@/lib/meals";
import { loadFamilyTargetsDetailed } from "@/lib/family-targets";
import { parseMicros } from "@/lib/micros";
import {
  REVIEW_SCHEMA, followUpSystemPrompt, rangeDates, reviewMembers, reviewSystemPrompt, reviewUserMessage, sanitizeReview, summarizePlan, takeToken, thinkFilter,
  type PlanReview, type PlanSummary, type ReviewItem, type ReviewMeal, type ReviewRange,
} from "@/lib/plan-review";
import type { Family, MealSlot, MealStatus, Profile, Unit } from "@/lib/types";

type Member = { supabase: SupabaseClient; user: { id: string }; profile: Profile; family: Family };

// ───────────────────────────────────────── Límite de uso ─────────────────────────────────────────

const reviewCalls = new Map<string, number[]>();
const askCalls = new Map<string, number[]>();
const WINDOW_MS = 10 * 60_000;

/** Cada revisión es una llamada grande al modelo: pocas por usuario cada 10 minutos. */
export const allowReview = (userId: string) => takeToken(reviewCalls, userId, 6, WINDOW_MS);
export const allowAsk = (userId: string) => takeToken(askCalls, userId, 20, WINDOW_MS);

// ───────────────────────────────────────────── Datos ────────────────────────────────────────────

const FOOD_BASE = "id, key, name_es, name_en, category, default_unit, kcal_100g, g_per_unit, g_per_ml, protein_100g, carbs_100g, fat_100g";

type ItemRow = {
  meal_id?: string | null;
  series_id?: string | null;
  recipe_id?: string;
  quantity: number | null;
  unit: Unit | null;
  optional: boolean;
  food: (Omit<ReviewItem["food"], "micros_100g"> & { micros_100g?: unknown }) | null;
};

type MealRow = {
  id: string;
  date: string;
  slot: MealSlot;
  status: MealStatus;
  title: string | null;
  recipe_id: string | null;
  series_id: string | null;
  custom_items?: boolean;
  portion_scale: number | string | null;
  kcal_per_serving: number | null;
  recipe: { name_es: string; name_en: string; servings: number } | null;
  series?: { recipe_id: string | null; custom_items: boolean } | null;
};

/**
 * Ingredientes de tablas con un alimento embebido. Pide también foods.micros_100g; si la base todavía
 * no tiene esa columna (migración pendiente), repite sin ella: los micros quedan "sin dato", nunca 0.
 */
async function selectItems(supabase: SupabaseClient, table: "meal_items" | "recipe_ingredients", cols: string, column: string, ids: string[]): Promise<ItemRow[]> {
  if (!ids.length) return [];
  const run = (food: string) => supabase.from(table).select(`${cols}, quantity, unit, optional, food:foods(${food})`).in(column, ids);
  let { data, error } = await run(`${FOOD_BASE}, micros_100g`);
  if (error) ({ data, error } = await run(FOOD_BASE));
  if (error) throw new Error(error.message);
  return ((data ?? []) as unknown as ItemRow[]).filter((r) => r.food);
}

const toItem = (r: ItemRow): ReviewItem => ({
  quantity: r.quantity != null ? Number(r.quantity) : null,
  unit: r.unit,
  optional: !!r.optional,
  food: {
    ...r.food!,
    g_per_ml: r.food!.g_per_ml ?? 1,
    micros_100g: parseMicros(r.food!.micros_100g),
  },
});

/**
 * Comidas del rango (sin las canceladas) con sus ingredientes efectivos, con la misma prioridad que
 * `loadMealItems` (src/lib/meal-items.ts) pero en pocas consultas: los editados para la comida, los
 * editados para su recurrencia (si sigue siendo la misma receta) o los de la receta. Respeta RLS.
 */
export async function loadReviewMeals(supabase: SupabaseClient, familyId: string, from: string, to: string): Promise<ReviewMeal[]> {
  const base = "id, date, slot, status, title, recipe_id, series_id, portion_scale, kcal_per_serving, recipe:recipes(name_es, name_en, servings)";
  const query = (cols: string) =>
    supabase.from("meals").select(cols).eq("family_id", familyId).gte("date", from).lte("date", to).neq("status", "cancelled").order("date");
  let { data, error } = await query(`${base}, custom_items, series:meal_series(recipe_id, custom_items)`);
  // Sin la migración de ingredientes editables: se usan los de la receta.
  if (error) ({ data, error } = await query(base));
  if (error) throw new Error(error.message);
  const meals = (data ?? []) as unknown as MealRow[];

  const own = meals.filter((m) => m.custom_items);
  const bySeries = meals.filter((m) => !m.custom_items && m.series_id && m.series?.custom_items && m.series.recipe_id === m.recipe_id);
  const byRecipe = meals.filter((m) => !own.includes(m) && !bySeries.includes(m) && m.recipe_id);

  const [mealRows, seriesRows, recipeRows] = await Promise.all([
    selectItems(supabase, "meal_items", "meal_id", "meal_id", own.map((m) => m.id)),
    selectItems(supabase, "meal_items", "series_id", "series_id", [...new Set(bySeries.map((m) => m.series_id!))]),
    selectItems(supabase, "recipe_ingredients", "recipe_id", "recipe_id", [...new Set(byRecipe.map((m) => m.recipe_id!))]),
  ]);
  const group = (rows: ItemRow[], key: (r: ItemRow) => string | null | undefined) => {
    const map = new Map<string, ReviewItem[]>();
    for (const r of rows) {
      const k = key(r);
      if (k) map.set(k, [...(map.get(k) ?? []), toItem(r)]);
    }
    return map;
  };
  const ofMeal = group(mealRows, (r) => r.meal_id);
  const ofSeries = group(seriesRows, (r) => r.series_id);
  const ofRecipe = group(recipeRows, (r) => r.recipe_id);

  return meals.map((m) => {
    const items = own.includes(m)
      ? (ofMeal.get(m.id) ?? [])
      : bySeries.includes(m)
        ? (ofSeries.get(m.series_id!) ?? [])
        : m.recipe_id
          ? (ofRecipe.get(m.recipe_id) ?? [])
          : [];
    const title = m.title?.trim() ?? "";
    return {
      id: m.id,
      date: m.date,
      slot: m.slot,
      status: m.status,
      name_es: m.recipe?.name_es ?? title,
      name_en: m.recipe?.name_en ?? title,
      dishKey: m.recipe_id ?? `t:${title.toLowerCase()}`,
      servings: m.recipe?.servings ?? null,
      scale: Number(m.portion_scale) || 1,
      kcalManual: m.kcal_per_serving,
      items,
    };
  });
}

/**
 * Resumen del plan para quien mira. Las personas pasan por `reviewMembers` (privacidad): un hijo solo
 * se ve a sí mismo; de otros adultos solo van kcal y macros, nunca su meta ni su peso.
 */
export async function loadPlanSummary(session: Member, range: ReviewRange, anchor: string, locale: "es" | "en"): Promise<PlanSummary> {
  const { supabase, family, user, profile } = session;
  const isParent = profile.role === "parent";
  const today = todayIn(family.timezone);
  const dates = rangeDates(range, anchor, today);
  const [targets, meals] = await Promise.all([
    loadFamilyTargetsDetailed({ supabase, userId: user.id, isParent, family }),
    loadReviewMeals(supabase, family.id, dates[0], dates[dates.length - 1]),
  ]);
  const members = reviewMembers(targets, { userId: user.id, isParent });
  return summarizePlan({
    dates, today, slots: slotsFor(family.meals_per_day), mealsPerDay: family.meals_per_day, members, meals, locale, viewer: { isParent },
  });
}

// ─────────────────────────────────────────────── IA ─────────────────────────────────────────────

/** La revisión: una llamada JSON validada con zod. Lanza si la IA no responde o la respuesta no sirve. */
export async function askPlanReview(summary: PlanSummary, locale: "es" | "en"): Promise<PlanReview> {
  const raw = await completeJson({
    model: requireModel("INFERHUB_CHAT_MODEL"),
    messages: [
      { role: "system", content: reviewSystemPrompt(locale, summary) },
      { role: "user", content: reviewUserMessage(summary, locale) },
    ],
    name: "plan_review",
    schema: REVIEW_SCHEMA,
    temperature: 0.4,
    reasoningEffort: "low",
    // La ruta tiene 60 s: se deja margen para validar.
    budgetMs: 50_000,
  });
  return sanitizeReview(raw, summary);
}

export type ChatTurn = { role: "user" | "model"; text: string };

/**
 * Respuesta a una pregunta de seguimiento, en streaming: va pasando el texto visible (sin el
 * razonamiento <think> de algunos modelos). Si el proveedor no acepta streaming, responde de una vez.
 */
export async function streamFollowUp(
  args: { summary: PlanSummary; review: PlanReview; history: ChatTurn[]; locale: "es" | "en" },
  onText: (delta: string) => void,
): Promise<void> {
  const client = getClient();
  const params = {
    model: requireModel("INFERHUB_CHAT_MODEL"),
    temperature: 0.4,
    messages: [
      { role: "system" as const, content: followUpSystemPrompt(args.locale, args.summary, args.review) },
      ...args.history.map((m) => ({ role: m.role === "model" ? ("assistant" as const) : ("user" as const), content: m.text })),
    ],
  };
  const options = { timeout: 45_000, maxRetries: 0 };
  const filter = thinkFilter();
  let started = false;
  try {
    const stream = await client.chat.completions.create({ ...params, stream: true }, options);
    for await (const chunk of stream) {
      const delta = chunk.choices?.[0]?.delta?.content;
      if (!delta) continue;
      started = true;
      const text = filter.push(delta);
      if (text) onText(text);
    }
  } catch (e) {
    if (!(e instanceof OpenAI.BadRequestError) || started) throw e;
    const completion = await client.chat.completions.create(params, options);
    const text = filter.push(completion.choices[0]?.message?.content ?? "");
    if (text) onText(text);
  }
}
