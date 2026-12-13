/**
 * Cálculos del detalle de una comida y del editor de ingredientes (funciones puras, sin React ni Supabase).
 *
 * - En el editor las cantidades son las de **todo el plato tal como se cocina**: las guardadas (de la receta,
 *   para las porciones que rinde) multiplicadas por meals.portion_scale. Al guardar se dividen de vuelta.
 * - "Porción estándar" = el plato dividido entre las porciones que rinde (receta × escala).
 * - Metas del visor para esta comida: su meta diaria × la parte del día que le toca a la comida.
 */
import { ingredientKcal, ingredientMacros, portionFor, type Macros } from "./nutrition";
import { ingredientMicros, macroTargets, microTargets, MICRO_KEYS, MICROS, type MicroFood, type MicroKey, type Micros, type WeightGoal } from "./micros";
import type { Food, Unit } from "./types";

// ───────────────────────────────────────── Metas del visor ──────────────────────────────────────

/**
 * Datos derivados de una persona para calcular sus metas (edad, sexo y dirección de su meta de peso).
 * Se arma en el servidor (src/lib/family-targets.ts) y NO se envía al cliente: solo las metas ya calculadas.
 */
export type NutritionProfile = {
  key: string;
  /** kcal/día; null si faltan datos o es lactante. */
  kcal: number | null;
  /** Años cumplidos; null si falta la fecha de nacimiento. */
  years: number | null;
  sex: "female" | "male" | null;
  /** Hacia dónde va su meta de peso (los menores siempre "maintain": no se les pone déficit). */
  goal: WeightGoal;
};

/** Metas de quien mira para ESTA comida (lo que devuelve la API de porciones). */
export type ViewerTargets = {
  key: string;
  /** kcal que le tocan en esta comida; null sin datos. */
  mealKcal: number | null;
  /** Gramos de proteína / carbohidratos / grasa que le tocan en esta comida. */
  mealMacros: Macros | null;
  /** Metas DIARIAS de micros (DRI); los chips muestran qué % cubre la porción. */
  dailyMicros: Record<MicroKey, number> | null;
};

export function viewerTargets(p: NutritionProfile, share: number): ViewerTargets {
  const hasKcal = p.kcal != null && p.kcal > 0;
  let mealMacros: Macros | null = null;
  if (hasKcal && p.years != null) {
    const day = macroTargets(p.kcal!, { years: p.years, goal: p.goal });
    mealMacros = { protein: Math.round(day.protein * share), carbs: Math.round(day.carbs * share), fat: Math.round(day.fat * share) };
  }
  return {
    key: p.key,
    mealKcal: hasKcal ? Math.round(p.kcal! * share) : null,
    mealMacros,
    dailyMicros: p.years != null ? microTargets({ years: p.years, sex: p.sex }) : null,
  };
}

/**
 * Color de un chip de micro según qué parte de la meta DIARIA cubre la porción, comparado con la parte del
 * día que le toca a la comida (`share`):
 *   good  ≥ 80 % de lo que le toca · low < 40 % · ok en medio.
 *   Sodio (tope): high si pasa 125 % de lo que le toca; si no, ok.
 */
export type MicroTone = "good" | "ok" | "low" | "high";

export function microTone(key: MicroKey, fraction: number, share: number): MicroTone {
  const s = Math.max(0.05, share);
  if (MICROS.find((m) => m.key === key)?.limit) return fraction > s * 1.25 ? "high" : "ok";
  if (fraction >= s * 0.8) return "good";
  if (fraction < s * 0.4) return "low";
  return "ok";
}

// ─────────────────────────────────────────── Editor ─────────────────────────────────────────────

export type EditorFood = Pick<
  Food,
  "id" | "name_es" | "name_en" | "emoji" | "image_url" | "default_unit" | "category" | "kcal_100g" | "g_per_unit" | "g_per_ml" | "protein_100g" | "carbs_100g" | "fat_100g"
> &
  MicroFood;

export type EditorRow = {
  food_id: string;
  food: EditorFood;
  /** Cantidad para TODO el plato (ya multiplicada por la escala); null = al gusto. */
  quantity: number | null;
  unit: Unit;
  optional: boolean;
  /** Quitado (se puede deshacer); no cuenta ni se guarda. */
  removed: boolean;
};

type StoredItem = { food_id: string; quantity: number | null; unit: Unit | null; optional: boolean; food: EditorFood };

const clean = (q: number) => +q.toFixed(3);

/** Ingredientes guardados → filas del editor con las cantidades del plato completo. */
export function dishRows(items: StoredItem[], scale: number): EditorRow[] {
  const s = scale > 0 ? scale : 1;
  return items.map((it) => ({
    food_id: it.food_id,
    food: it.food,
    quantity: it.quantity != null && it.unit != null ? clean(it.quantity * s) : null,
    unit: it.unit ?? it.food.default_unit ?? "unit",
    optional: it.optional,
    removed: false,
  }));
}

/** Filas del editor → lo que se guarda (cantidades de la receta: se divide por la escala). */
export function toItemInputs(rows: EditorRow[], scale: number) {
  const s = scale > 0 ? scale : 1;
  return rows
    .filter((r) => !r.removed)
    .map((r) => ({ food_id: r.food_id, quantity: r.quantity != null && r.quantity > 0 ? clean(r.quantity / s) : null, unit: r.unit, optional: r.optional }));
}

/** ¿Cambió algo respecto a lo cargado? (para avisar antes de salir sin guardar). */
export function isDirty(rows: EditorRow[], initial: EditorRow[]): boolean {
  const a = rows.filter((r) => !r.removed);
  if (a.length !== initial.length) return true;
  return a.some((r, i) => {
    const b = initial[i];
    return !b || b.food_id !== r.food_id || b.quantity !== r.quantity || b.unit !== r.unit || b.optional !== r.optional;
  });
}

export type Totals = Macros & {
  kcal: number;
  micros: Micros;
  /** false si a algún obligatorio le falta el dato de kcal (el total es un mínimo). */
  kcalComplete: boolean;
  macrosComplete: boolean;
  /** Obligatorios sin datos de micros. */
  microsMissing: number;
  /** Obligatorios que cuentan. */
  counted: number;
};

const asItem = (r: EditorRow) => ({ quantity: r.quantity, unit: r.quantity != null ? r.unit : null, optional: r.optional, food: r.food });

/** kcal, macros y micros de los obligatorios que no se quitaron. */
export function dishTotals(rows: EditorRow[]): Totals {
  const t: Totals = { kcal: 0, protein: 0, carbs: 0, fat: 0, micros: {}, kcalComplete: true, macrosComplete: true, microsMissing: 0, counted: 0 };
  for (const r of rows) {
    if (r.removed || r.optional) continue;
    t.counted++;
    const item = asItem(r);
    const k = ingredientKcal(item);
    if (k == null) t.kcalComplete = false;
    else t.kcal += k;
    const m = ingredientMacros(item);
    if (!m) t.macrosComplete = false;
    else {
      t.protein += m.protein;
      t.carbs += m.carbs;
      t.fat += m.fat;
    }
    const mi = ingredientMicros(item);
    if (!mi) t.microsMissing++;
    else for (const key of MICRO_KEYS) if (mi[key] != null) t.micros[key] = (t.micros[key] ?? 0) + mi[key]!;
  }
  return t;
}

/** Totales multiplicados por `factor` (ej. 1/porciones para una porción estándar). */
export function scaleTotals(t: Totals, factor: number): Totals {
  const micros: Micros = {};
  for (const k of MICRO_KEYS) if (t.micros[k] != null) micros[k] = t.micros[k]! * factor;
  return { ...t, kcal: t.kcal * factor, protein: t.protein * factor, carbs: t.carbs * factor, fat: t.fat * factor, micros };
}

/** Porciones estándar que rinde el plato: las de la receta × la escala; sin receta, `fallback` (≥ 1). */
export function dishServings(recipeServings: number | null | undefined, scale: number, fallback = 1): number {
  if (recipeServings && recipeServings > 0) return recipeServings * (scale > 0 ? scale : 1);
  return Math.max(1, fallback);
}

/** Porción (múltiplos de ¼, entre ¼ y 2) de quien mira, con la misma regla de la tabla de porciones. */
export function viewerPortion(mealKcal: number | null, kcalPerServing: number): number | null {
  if (mealKcal == null || mealKcal <= 0 || kcalPerServing <= 0) return null;
  return portionFor(mealKcal, 1, kcalPerServing).portion;
}

// ─────────────────────────────────────── Cantidades ─────────────────────────────────────────────

/** Rango razonable de un ingrediente para todo el plato. */
const RANGE: Record<Unit, [number, number]> = { g: [1, 5000], ml: [1, 5000], kg: [0.01, 5], l: [0.01, 5], unit: [0.25, 50] };

export function clampQuantity(q: number, unit: Unit): number {
  const [lo, hi] = RANGE[unit];
  if (!Number.isFinite(q)) return lo;
  return Math.min(hi, Math.max(lo, q));
}

/** Redondeo "de cocina": g/ml a 5 (a 1 si es poco), kg/l a 0.05, unidades a ¼. */
export function roundQuantity(q: number, unit: Unit): number {
  switch (unit) {
    case "g":
    case "ml":
      return q < 20 ? Math.round(q) : Math.round(q / 5) * 5;
    case "kg":
    case "l":
      return Math.round(q * 20) / 20;
    case "unit":
      return Math.round(q * 4) / 4;
  }
}

/** Paso del − / +, según la unidad y la cantidad. */
export function quantityStep(q: number | null, unit: Unit): number {
  const v = q ?? 0;
  switch (unit) {
    case "g":
    case "ml":
      return v < 50 ? 5 : v < 500 ? 10 : 50;
    case "kg":
    case "l":
      return 0.05;
    case "unit":
      return v < 2 ? 0.25 : 1;
  }
}

/** Sube o baja un paso (sin bajar del mínimo de la unidad). Desde "al gusto" empieza en un paso. */
export function stepQuantity(q: number | null, unit: Unit, dir: 1 | -1): number {
  if (q == null || q <= 0) return dir > 0 ? quantityStep(0, unit) : RANGE[unit][0];
  const step = quantityStep(dir < 0 ? q - 1e-9 : q, unit);
  const next = Math.round((q + dir * step) / step) * step;
  return clean(clampQuantity(next, unit));
}

/**
 * Cantidad sugerida por la IA, acotada: dentro del rango de la unidad y entre ¼ y 4 veces la actual
 * (cambios más bruscos no son un "ajuste"). Redondeada para cocinar.
 */
export function clampSuggested(current: number | null, suggested: number, unit: Unit): number {
  let q = suggested;
  if (current != null && current > 0) q = Math.min(current * 4, Math.max(current * 0.25, q));
  return clean(clampQuantity(roundQuantity(clampQuantity(q, unit), unit), unit));
}

// ─────────────────────────────────────── Sugerencias ────────────────────────────────────────────

export type Adjustment = { food_id: string; quantity: number; unit: Unit; reason: string };
export type Removal = { food_id: string; reason: string };
export type Addition = { food: EditorFood; quantity: number; unit: Unit; reason: string };

export type MealSuggestion = {
  summary: string;
  adjustments: Adjustment[];
  removals: Removal[];
  additions: Addition[];
};

export function applyAdjustment(rows: EditorRow[], a: Adjustment): EditorRow[] {
  return rows.map((r) => (r.food_id === a.food_id ? { ...r, quantity: a.quantity, unit: a.unit, removed: false } : r));
}

export function setRemoved(rows: EditorRow[], foodId: string, removed: boolean): EditorRow[] {
  return rows.map((r) => (r.food_id === foodId ? { ...r, removed } : r));
}

/** Agrega un alimento (o lo recupera si estaba quitado). */
export function addFood(rows: EditorRow[], food: EditorFood, quantity: number | null, unit: Unit): EditorRow[] {
  const existing = rows.find((r) => r.food_id === food.id);
  if (existing) return rows.map((r) => (r.food_id === food.id ? { ...r, removed: false, quantity: quantity ?? r.quantity, unit: quantity != null ? unit : r.unit } : r));
  return [...rows, { food_id: food.id, food, quantity, unit, optional: false, removed: false }];
}

/** ¿Esta sugerencia ya está aplicada? (para ocultar el chip). */
export const isApplied = (rows: EditorRow[], a: Adjustment) => rows.some((r) => r.food_id === a.food_id && !r.removed && r.quantity === a.quantity && r.unit === a.unit);
export const isAdded = (rows: EditorRow[], a: Addition) => rows.some((r) => r.food_id === a.food.id && !r.removed);

/** Aplica todo: ajustes, quitados y añadidos. */
export function applySuggestion(rows: EditorRow[], s: MealSuggestion): EditorRow[] {
  let out = rows;
  for (const a of s.adjustments) out = applyAdjustment(out, a);
  for (const r of s.removals) out = setRemoved(out, r.food_id, true);
  for (const a of s.additions) out = addFood(out, a.food, a.quantity, a.unit);
  return out;
}
