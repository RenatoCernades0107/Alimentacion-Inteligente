import { NextResponse, type NextRequest } from "next/server";
import { getSession } from "@/lib/session";
import { loadMealItems } from "@/lib/meal-items";
import { loadFamilyNutrition } from "@/lib/family-targets";
import { kcalPerServing, macrosPerServing, type Macros } from "@/lib/nutrition";
import { microsPerServing, type Micros } from "@/lib/micros";
import { viewerTargets } from "@/lib/meal-editor";
import { buildPortions, type MealPortionsResponse } from "@/lib/portions";
import { mealTime, slotTimes } from "@/lib/meal-times";
import type { MealSlot } from "@/lib/types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Tabla de porciones de una comida: cuánto le corresponde a cada integrante según su meta diaria.
 * Se pide al abrir la comida (no en cada carga de Inicio/Calendario) y devuelve solo datos derivados.
 * Además: los micros por porción y las metas de QUIEN MIRA para esta comida (kcal, macros y micros
 * diarios). Las metas de los demás integrantes nunca salen del servidor.
 */
export async function GET(_request: NextRequest, ctx: RouteContext<"/api/meals/[id]/portions">) {
  const { id } = await ctx.params;
  if (!UUID.test(id)) return NextResponse.json({ error: "invalid" }, { status: 400 });

  const session = await getSession();
  if (!session?.family || !session.profile.role) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { supabase, user, family, profile } = session;

  // El cliente con RLS del usuario garantiza que la comida es de su familia.
  const { data } = await supabase
    .from("meals")
    .select("id, date, slot, time, portion_scale, kcal_per_serving, recipe:recipes(servings)")
    .eq("id", id)
    .maybeSingle();
  if (!data) return NextResponse.json({ error: "not found" }, { status: 404 });
  const meal = data as unknown as {
    id: string;
    date: string;
    slot: MealSlot;
    time: string | null;
    portion_scale: number;
    kcal_per_serving: number | null;
    recipe: { servings: number } | null;
  };

  let perServing: number | null = null;
  let complete = true;
  let optionalKcal = 0;
  let macros: Macros | null = null;
  let micros: Micros | null = null;
  let microsMissing = 0;
  if (meal.recipe) {
    // Con los ingredientes efectivos de la comida (los editados, si los hay).
    const { items } = await loadMealItems(supabase, meal.id);
    const r = kcalPerServing(items, meal.recipe.servings);
    perServing = r.kcal;
    complete = r.complete;
    optionalKcal = r.optionalKcal;
    // Sin el dato de algún obligatorio (alimentos propios) los macros quedarían cortos: mejor no mostrarlos.
    const m = macrosPerServing(items, meal.recipe.servings);
    if (m.complete) macros = { protein: m.protein, carbs: m.carbs, fat: m.fat };
    // Micros: con lo que haya (los alimentos sin dato se cuentan en `microsMissing`).
    const mi = microsPerServing(items, meal.recipe.servings);
    micros = mi.micros;
    microsMissing = mi.missing;
  } else {
    perServing = meal.kcal_per_serving;
  }

  // La franja se reparte entre las comidas planificadas ese día (una sopa y un segundo, por ejemplo).
  const { count: others } = await supabase
    .from("meals")
    .select("id", { count: "exact", head: true })
    .eq("family_id", family.id)
    .eq("date", meal.date)
    .eq("slot", meal.slot)
    .neq("id", meal.id)
    .in("status", ["planned", "completed"]);

  const { targets, profiles } = await loadFamilyNutrition({ supabase, userId: user.id, isParent: profile.role === "parent", family });
  const portions = buildPortions({
    targets,
    kcalPerServing: perServing,
    complete,
    optionalKcal,
    macrosPerServing: macros,
    slot: meal.slot,
    mealsPerDay: family.meals_per_day,
    recipeServings: meal.recipe?.servings ?? null,
    scale: Number(meal.portion_scale) || 1,
    siblings: 1 + (others ?? 0),
  });
  const mine = profiles.get(`p:${user.id}`);
  const body: MealPortionsResponse = {
    ...portions,
    microsPerServing: portions.kcalPerServing !== null ? micros : null,
    microsMissing,
    viewer: mine ? viewerTargets(mine, portions.share) : null,
    time: mealTime(meal, slotTimes(family.slot_times)),
  };
  return NextResponse.json(body, { headers: { "Cache-Control": "no-store" } });
}
