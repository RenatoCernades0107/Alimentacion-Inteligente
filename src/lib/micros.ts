/**
 * Micronutrientes (vitaminas, minerales y fibra) y metas diarias de macro y micronutrientes.
 *
 * - Los alimentos guardan sus micros por 100 g en foods.micros_100g (jsonb con las claves de MICROS).
 * - Metas diarias: DRI del IOM / National Academies (RDA o AI; para sodio el límite CDRR de 2019).
 *   No hay metas para menores de 12 meses (lactancia / fórmula).
 * - Metas de macros: reparto de las kcal del día dentro de los rangos AMDR, más proteína si la meta es
 *   bajar de peso.
 * En tiempo de ejecución solo importa `toGrams` de nutrition.ts (sin imports de servidor).
 */
import { toGrams, type NutritionItem } from "./nutrition";
import type { Macros } from "./nutrition";

export type MicroKey =
  | "fiber"
  | "calcium"
  | "iron"
  | "magnesium"
  | "potassium"
  | "sodium"
  | "zinc"
  | "vit_a"
  | "vit_c"
  | "vit_d"
  | "vit_b12"
  | "folate";

export type MicroUnit = "g" | "mg" | "µg";

/**
 * Orden, unidad y tipo de cada micro. `limit` = es un tope (sodio): pasarse es lo malo, no quedarse corto.
 * Las vitaminas A (µg RAE) y folato (µg DFE) usan las unidades de las DRI.
 */
export const MICROS: { key: MicroKey; unit: MicroUnit; limit?: boolean }[] = [
  { key: "fiber", unit: "g" },
  { key: "calcium", unit: "mg" },
  { key: "iron", unit: "mg" },
  { key: "magnesium", unit: "mg" },
  { key: "potassium", unit: "mg" },
  { key: "zinc", unit: "mg" },
  { key: "vit_a", unit: "µg" },
  { key: "vit_c", unit: "mg" },
  { key: "vit_d", unit: "µg" },
  { key: "vit_b12", unit: "µg" },
  { key: "folate", unit: "µg" },
  { key: "sodium", unit: "mg", limit: true },
];

export const MICRO_KEYS: MicroKey[] = MICROS.map((m) => m.key);

export type Micros = Partial<Record<MicroKey, number>>;

/** Alimento con micros por 100 g (null = sin dato). */
export type MicroFood = NutritionItem["food"] & { micros_100g?: Micros | null };
export type MicroItem = Omit<NutritionItem, "food"> & { food: MicroFood };

/** Lee micros_100g de la base: solo claves conocidas con números ≥ 0. */
export function parseMicros(v: unknown): Micros | null {
  if (!v || typeof v !== "object") return null;
  const out: Micros = {};
  for (const k of MICRO_KEYS) {
    const n = (v as Record<string, unknown>)[k];
    if (typeof n === "number" && Number.isFinite(n) && n >= 0) out[k] = n;
  }
  return Object.keys(out).length ? out : null;
}

/** Micros de un ingrediente; {} sin cantidad ("al gusto"); null si falta el dato o no se pasa a gramos. */
export function ingredientMicros(item: MicroItem): Micros | null {
  if (item.quantity == null || item.unit == null) return {};
  const per100 = item.food.micros_100g;
  if (!per100) return null;
  const grams = toGrams(item.food, item.quantity, item.unit);
  if (grams == null) return null;
  const out: Micros = {};
  for (const k of MICRO_KEYS) {
    const v = per100[k];
    if (v != null) out[k] = (grams * v) / 100;
  }
  return out;
}

/**
 * Micros por porción con los ingredientes obligatorios. `missing` = ingredientes obligatorios sin dato
 * (el total es un mínimo: lo real puede ser más).
 */
export function microsPerServing(items: MicroItem[], servings: number): { micros: Micros; missing: number } {
  const total: Micros = {};
  let missing = 0;
  for (const item of items) {
    if (item.optional) continue;
    const m = ingredientMicros(item);
    if (!m) {
      missing++;
      continue;
    }
    for (const k of MICRO_KEYS) if (m[k] != null) total[k] = (total[k] ?? 0) + m[k]!;
  }
  const n = Math.max(1, servings);
  const micros: Micros = {};
  for (const k of MICRO_KEYS) if (total[k] != null) micros[k] = round(total[k]! / n);
  return { micros, missing };
}

const round = (v: number) => (v >= 10 ? Math.round(v) : Math.round(v * 10) / 10);

// ───────────────────────────────────────── Metas diarias ────────────────────────────────────────

type Sex = "female" | "male";
type Band = "1-3" | "4-8" | "9-13" | "14-18" | "19-30" | "31-50" | "51-70" | "71+";

function bandOf(years: number): Band | null {
  if (years < 1) return null;
  if (years <= 3) return "1-3";
  if (years <= 8) return "4-8";
  if (years <= 13) return "9-13";
  if (years <= 18) return "14-18";
  if (years <= 30) return "19-30";
  if (years <= 50) return "31-50";
  if (years <= 70) return "51-70";
  return "71+";
}

/** [hombre, mujer] por tramo de edad. Fuente: DRI (IOM 1997–2011, potasio y sodio NASEM 2019). */
const DRI: Record<MicroKey, Record<Band, [number, number]>> = {
  fiber: { "1-3": [19, 19], "4-8": [25, 25], "9-13": [31, 26], "14-18": [38, 26], "19-30": [38, 25], "31-50": [38, 25], "51-70": [30, 21], "71+": [30, 21] },
  calcium: { "1-3": [700, 700], "4-8": [1000, 1000], "9-13": [1300, 1300], "14-18": [1300, 1300], "19-30": [1000, 1000], "31-50": [1000, 1000], "51-70": [1000, 1200], "71+": [1200, 1200] },
  iron: { "1-3": [7, 7], "4-8": [10, 10], "9-13": [8, 8], "14-18": [11, 15], "19-30": [8, 18], "31-50": [8, 18], "51-70": [8, 8], "71+": [8, 8] },
  magnesium: { "1-3": [80, 80], "4-8": [130, 130], "9-13": [240, 240], "14-18": [410, 360], "19-30": [400, 310], "31-50": [420, 320], "51-70": [420, 320], "71+": [420, 320] },
  potassium: { "1-3": [2000, 2000], "4-8": [2300, 2300], "9-13": [2500, 2300], "14-18": [3000, 2300], "19-30": [3400, 2600], "31-50": [3400, 2600], "51-70": [3400, 2600], "71+": [3400, 2600] },
  zinc: { "1-3": [3, 3], "4-8": [5, 5], "9-13": [8, 8], "14-18": [11, 9], "19-30": [11, 8], "31-50": [11, 8], "51-70": [11, 8], "71+": [11, 8] },
  vit_a: { "1-3": [300, 300], "4-8": [400, 400], "9-13": [600, 600], "14-18": [900, 700], "19-30": [900, 700], "31-50": [900, 700], "51-70": [900, 700], "71+": [900, 700] },
  vit_c: { "1-3": [15, 15], "4-8": [25, 25], "9-13": [45, 45], "14-18": [75, 65], "19-30": [90, 75], "31-50": [90, 75], "51-70": [90, 75], "71+": [90, 75] },
  vit_d: { "1-3": [15, 15], "4-8": [15, 15], "9-13": [15, 15], "14-18": [15, 15], "19-30": [15, 15], "31-50": [15, 15], "51-70": [15, 15], "71+": [20, 20] },
  vit_b12: { "1-3": [0.9, 0.9], "4-8": [1.2, 1.2], "9-13": [1.8, 1.8], "14-18": [2.4, 2.4], "19-30": [2.4, 2.4], "31-50": [2.4, 2.4], "51-70": [2.4, 2.4], "71+": [2.4, 2.4] },
  folate: { "1-3": [150, 150], "4-8": [200, 200], "9-13": [300, 300], "14-18": [400, 400], "19-30": [400, 400], "31-50": [400, 400], "51-70": [400, 400], "71+": [400, 400] },
  sodium: { "1-3": [1200, 1200], "4-8": [1500, 1500], "9-13": [1800, 1800], "14-18": [2300, 2300], "19-30": [2300, 2300], "31-50": [2300, 2300], "51-70": [2300, 2300], "71+": [2300, 2300] },
};

/**
 * Meta diaria de cada micro para una persona. Sin sexo se usa el valor más alto de los dos (para los
 * topes, el más bajo). null para menores de 1 año.
 */
export function microTargets(p: { years: number; sex: Sex | null }): Record<MicroKey, number> | null {
  const band = bandOf(p.years);
  if (!band) return null;
  const out = {} as Record<MicroKey, number>;
  for (const { key, limit } of MICROS) {
    const [m, f] = DRI[key][band];
    out[key] = p.sex === "male" ? m : p.sex === "female" ? f : limit ? Math.min(m, f) : Math.max(m, f);
  }
  return out;
}

export type WeightGoal = "lose" | "maintain" | "gain";

/**
 * Gramos diarios de proteína, carbohidratos y grasa para unas kcal, dentro de los AMDR:
 *   adultos  P 10–35 % · C 45–65 % · G 20–35 %   (se usa P 20 %, G 30 %; bajando de peso P 25 %, G 30 %)
 *   4–18     P 10–30 % · G 25–35 %               (P 15 %, G 30 %)
 *   1–3      P 5–20 %  · G 30–40 %               (P 12 %, G 35 %)
 * Los carbohidratos son el resto.
 */
export function macroTargets(kcal: number, p: { years: number; goal?: WeightGoal }): Macros {
  let protein = 0.2;
  let fat = 0.3;
  if (p.years < 4) {
    protein = 0.12;
    fat = 0.35;
  } else if (p.years < 18) {
    protein = 0.15;
  } else if (p.goal === "lose") {
    protein = 0.25;
  }
  const carbs = 1 - protein - fat;
  return { protein: Math.round((kcal * protein) / 4), carbs: Math.round((kcal * carbs) / 4), fat: Math.round((kcal * fat) / 9) };
}

/** Fracción (0–∞) de la meta que cubre una cantidad; null si no hay meta. */
export const coverage = (amount: number | undefined, target: number | undefined) =>
  amount == null || !target ? null : amount / target;
