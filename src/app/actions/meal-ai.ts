"use server";

import { z } from "zod";
import { requireParent } from "@/lib/session";
import { completeJson, hasAi, requireModel } from "@/lib/ai";
import { loadFamilyNutrition } from "@/lib/family-targets";
import { parseMicros } from "@/lib/micros";
import { slotShare } from "@/lib/nutrition";
import { dishServings, dishTotals, scaleTotals, viewerPortion, viewerTargets, type EditorFood, type EditorRow, type MealSuggestion } from "@/lib/meal-editor";
import { MEAL_AI_SCHEMA, MealAiReply, ageBandLabel, buildMealAiMessages, normalizeMealAiReply, type AiMember } from "@/lib/meal-ai";
import { UNITS } from "@/lib/units";
import type { MealSlot, Unit } from "@/lib/types";

/**
 * Recomendación de la IA para los ingredientes de una comida. Solo se llama cuando el usuario toca
 * "Recomendar" (cuesta): no guarda nada, devuelve sugerencias que el editor aplica si el usuario quiere.
 */

const Uuid = z.string().uuid();
const Input = z.object({
  mealId: Uuid,
  locale: z.enum(["es", "en"]).catch("es"),
  items: z
    .array(
      z.object({
        food_id: Uuid,
        quantity: z.number().positive().finite().nullable(),
        unit: z.enum(UNITS as [Unit, ...Unit[]]),
        optional: z.boolean(),
      }),
    )
    .max(80),
});

export type MealAiInput = z.input<typeof Input>;
export type MealAiResult = { ok: true; suggestion: MealSuggestion } | { ok: false; error: "no_ai" | "invalid" | "failed" };

const FOOD_COLS = "id, name_es, name_en, emoji, image_url, default_unit, category, kcal_100g, g_per_unit, g_per_ml, protein_100g, carbs_100g, fat_100g, micros_100g";
/** Categorías de las que se ofrecen alimentos para añadir (no especias, bebidas ni snacks). */
const CANDIDATE_CATEGORIES = ["produce", "fruit", "legumes", "grains", "meat", "seafood", "dairy", "nuts", "frozen"];
const MAX_CANDIDATES = 220;

const toFood = (f: EditorFood): EditorFood => ({ ...f, micros_100g: parseMicros(f.micros_100g) });

export async function recommendMealItems(input: MealAiInput): Promise<MealAiResult> {
  const parsed = Input.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const { mealId, locale, items } = parsed.data;
  const { supabase, user, family, isParent } = await requireParent();
  if (!hasAi()) return { ok: false, error: "no_ai" };

  try {
    // Con RLS: la comida es de la familia de quien pide.
    const { data } = await supabase
      .from("meals")
      .select("id, date, slot, status, title, portion_scale, recipe:recipes(name_es, name_en, servings)")
      .eq("id", mealId)
      .maybeSingle();
    const meal = data as unknown as {
      id: string;
      date: string;
      slot: MealSlot;
      status: string;
      title: string | null;
      portion_scale: number;
      recipe: { name_es: string; name_en: string; servings: number } | null;
    } | null;
    if (!meal || meal.status === "completed" || meal.status === "cancelled") return { ok: false, error: "invalid" };

    // Los datos de los alimentos se leen de la base (no se confía en lo que manda el cliente).
    const ids = [...new Set(items.map((i) => i.food_id))];
    const [{ data: foods }, { data: pool }, { count: others }, nutrition] = await Promise.all([
      ids.length ? supabase.from("foods").select(FOOD_COLS).in("id", ids) : Promise.resolve({ data: [] }),
      supabase.from("foods").select(FOOD_COLS).in("category", CANDIDATE_CATEGORIES).not("kcal_100g", "is", null).order("name_es").limit(MAX_CANDIDATES),
      supabase
        .from("meals")
        .select("id", { count: "exact", head: true })
        .eq("family_id", family.id)
        .eq("date", meal.date)
        .eq("slot", meal.slot)
        .neq("id", meal.id)
        .in("status", ["planned", "completed"]),
      loadFamilyNutrition({ supabase, userId: user.id, isParent, family }),
    ]);
    const foodById = new Map(((foods ?? []) as EditorFood[]).map((f) => [f.id, toFood(f)]));
    const rows: EditorRow[] = items
      .filter((i) => foodById.has(i.food_id))
      .map((i) => ({ food_id: i.food_id, food: foodById.get(i.food_id)!, quantity: i.quantity, unit: i.unit, optional: i.optional, removed: false }));
    if (!rows.length) return { ok: false, error: "invalid" };

    const present = new Set(rows.map((r) => r.food_id));
    const candidates = ((pool ?? []) as EditorFood[]).filter((f) => !present.has(f.id)).map(toFood);

    const share = slotShare(meal.slot, family.meals_per_day) / (1 + (others ?? 0));
    const withKcal = nutrition.targets.filter((t) => t.state === "ok").length;
    const servings = dishServings(meal.recipe?.servings, Number(meal.portion_scale) || 1, withKcal || nutrition.targets.length);
    const per = scaleTotals(dishTotals(rows), 1 / servings);

    // Integrantes anónimos, solo con datos derivados.
    const members: AiMember[] = nutrition.targets
      .map((t) => nutrition.profiles.get(t.key))
      .filter((p) => !!p && (p.years == null || p.years >= 1))
      .map((p) => {
        const targets = viewerTargets(p!, share);
        return {
          self: p!.key === `p:${user.id}`,
          ageBand: ageBandLabel(p!.years),
          sex: p!.sex,
          goal: p!.goal,
          targets,
          portion: per.kcal > 0 ? viewerPortion(targets.mealKcal, per.kcal) : null,
        };
      });

    const ctx = {
      locale,
      mealName: meal.recipe ? (locale === "en" ? meal.recipe.name_en : meal.recipe.name_es) : (meal.title ?? ""),
      slot: meal.slot,
      servings,
      share,
      rows,
      candidates,
      members,
    };
    const { system, user: prompt } = buildMealAiMessages(ctx);
    const reply = await completeJson({
      model: requireModel("INFERHUB_CHAT_MODEL"),
      messages: [
        { role: "system", content: system },
        { role: "user", content: prompt },
      ],
      name: "meal_items_advice",
      schema: MEAL_AI_SCHEMA,
      temperature: 0.3,
      reasoningEffort: "low",
      budgetMs: 45_000,
    });
    const valid = MealAiReply.safeParse(reply);
    if (!valid.success) return { ok: false, error: "failed" };
    return { ok: true, suggestion: normalizeMealAiReply(valid.data, ctx) };
  } catch (e) {
    console.warn("meal ai failed:", e instanceof Error ? e.message : e);
    return { ok: false, error: "failed" };
  }
}
