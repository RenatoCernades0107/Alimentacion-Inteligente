/**
 * "¿Qué opina la IA de mi plan?": todo lo que se puede calcular sin base de datos ni IA.
 *
 * - `reviewMembers` decide qué integrantes entran en la revisión y qué se sabe de cada uno (privacidad).
 * - `summarizePlan` precalcula por día y por persona kcal, macros, micros, verduras, repeticiones,
 *   frituras / ultraprocesados y comidas faltantes: el modelo recibe cifras hechas y no hace cuentas.
 * - Prompts, esquema de la respuesta (zod) y `sanitizeReview`, que valida lo que devuelve el modelo.
 * Lo usa src/lib/plan-review-server.ts (carga de datos y llamadas a la IA).
 */
import { z } from "zod";
import { addDays, isValidDate, parseDate, startOfWeek } from "./dates";
import { kcalPerServing, macrosPerServing, slotShare, portionFor, toGrams, type Macros } from "./nutrition";
import { MICROS, macroTargets, microTargets, microsPerServing, type MicroFood, type MicroKey, type Micros } from "./micros";
import type { AgeBand, Sex } from "./body";
import type { MealSlot, MealStatus, Unit } from "./types";

// ─────────────────────────────────────────────── Rango ──────────────────────────────────────────

export const RANGES = ["today", "tomorrow", "week", "next7"] as const;
export type ReviewRange = (typeof RANGES)[number];

/** Días que abarca la revisión. "week" es la semana (lunes a domingo) del día que se está viendo. */
export function rangeDates(range: ReviewRange, anchor: string, today: string): string[] {
  const from =
    range === "today" ? today : range === "tomorrow" ? addDays(today, 1) : range === "next7" ? today : startOfWeek(isValidDate(anchor) ? anchor : today);
  const n = range === "today" || range === "tomorrow" ? 1 : 7;
  return Array.from({ length: n }, (_, i) => addDays(from, i));
}

// ───────────────────────────────────────────── Personas ─────────────────────────────────────────

/** Meta que se le dice al modelo: la dirección del peso (solo si se puede saber), "growth" en menores. */
export type ReviewGoal = "lose" | "maintain" | "gain" | "growth" | null;

/** Lo que llega de src/lib/family-targets.ts (loadFamilyTargetsDetailed), sin avatar ni links. */
export type MemberInput = {
  id: string;
  kind: "profile" | "dependent";
  name: string;
  kcal: number | null;
  state: "ok" | "incomplete" | "infant";
  stale: boolean;
  years: number | null;
  band: AgeBand | null;
  sex: Sex | null;
  direction: "lose" | "gain" | "maintain" | null;
};

export type ReviewMember = {
  /** Clave corta ("m1", "m2"…): es la que usa el modelo. */
  key: string;
  /** Solo el primer nombre. */
  name: string;
  isViewer: boolean;
  /** Menor de 18 (o sin edad conocida en un dependiente): nunca se le recomienda bajar de peso. */
  minor: boolean;
  band: AgeBand | null;
  goal: ReviewGoal;
  /** kcal diarias; null si faltan datos o es lactante. */
  kcal: number | null;
  state: "ok" | "incomplete" | "infant";
  stale: boolean;
  /** Metas diarias de macros (g) y micros; null si no hay kcal o es menor de 1 año. */
  macros: Macros | null;
  micros: Record<MicroKey, number> | null;
};

/**
 * Integrantes que entran en la revisión, según quién mira (README, "Privacidad"):
 * - Un hijo (no padre) solo se ve a sí mismo; lo demás se comenta a nivel familia.
 * - Un padre ve a todos. La dirección de la meta solo se incluye para él mismo y para los menores
 *   (siempre "growth": a un menor nunca se le plantea bajar de peso). De otro adulto solo van sus kcal y
 *   metas de macros calculadas SIN su meta (la proteína extra de "bajar" la delataría).
 * Nunca se usa el peso, la estatura ni la meta en kg de nadie (ni siquiera llegan aquí).
 */
export function reviewMembers(all: MemberInput[], viewer: { userId: string; isParent: boolean }): ReviewMember[] {
  const visible = viewer.isParent ? all : all.filter((m) => m.kind === "profile" && m.id === viewer.userId);
  // La propia persona primero.
  const sorted = [...visible].sort((a, b) => Number(b.id === viewer.userId) - Number(a.id === viewer.userId));
  return sorted.map((m, i) => {
    const isViewer = m.kind === "profile" && m.id === viewer.userId;
    const minor = m.years != null ? m.years < 18 : m.kind === "dependent";
    const goal: ReviewGoal = minor ? "growth" : isViewer ? m.direction : null;
    const kcal = m.state === "ok" ? m.kcal : null;
    const macroGoal = isViewer && !minor && m.direction ? m.direction : undefined;
    return {
      key: `m${i + 1}`,
      name: m.name.trim().split(/\s+/)[0] || "—",
      isViewer,
      minor,
      band: m.band,
      goal,
      kcal,
      state: m.state,
      stale: m.stale,
      macros: kcal != null && m.years != null ? macroTargets(kcal, { years: m.years, goal: macroGoal }) : null,
      micros: m.years != null ? microTargets({ years: m.years, sex: m.sex }) : null,
    };
  });
}

// ───────────────────────────────────────────── Comidas ──────────────────────────────────────────

export type ReviewFood = MicroFood & { key: string | null; category: string; name_es: string; name_en: string };
export type ReviewItem = { quantity: number | null; unit: Unit | null; optional: boolean; food: ReviewFood };

/** Comida del rango con sus ingredientes efectivos (los de src/lib/meal-items.ts). */
export type ReviewMeal = {
  id: string;
  date: string;
  slot: MealSlot;
  status: MealStatus;
  name_es: string;
  name_en: string;
  /** Receta (o el nombre, si no tiene) para detectar repeticiones. */
  dishKey: string;
  /** Porciones que rinde la receta; null = comida sin receta. */
  servings: number | null;
  /** Multiplicador de ingredientes (meals.portion_scale). */
  scale: number;
  /** kcal por porción ingresadas a mano (comidas sin receta). */
  kcalManual: number | null;
  items: ReviewItem[];
};

/** Alimentos ultraprocesados del catálogo (por `foods.key`). */
const ULTRA = new Set([
  "chips", "cookies", "candy", "pizza", "french_fries", "frozen_snacks", "ready_meal", "ice_cream", "burgers", "breaded_chicken",
  "bacon", "ham", "cold_cuts", "pate", "sausage", "chorizo", "instant_soup", "cereal", "cereal_bar", "hazelnut_spread",
  "mayonnaise", "ketchup", "bbq_sauce", "dressing", "margarine", "pastries", "cake", "panettone", "condensed_milk", "pudding",
]);
const FRIED_FOODS = new Set(["french_fries", "breaded_chicken", "chips", "frozen_snacks"]);
const FRIED_NAME = /\b(frit[oa]s?|fried|apanad[oa]s?|breaded|chicharr[oó]n(es)?|crispy|tempura|broaster|fries)\b/i;
const OILS = new Set(["vegetable_oil", "olive_oil", "lard", "butter", "margarine"]);
const ADDED_SUGAR = new Set(["sugar", "panela", "honey", "maple_syrup", "condensed_milk", "dulce_de_leche", "jam"]);
/** Verduras que en realidad son almidón (cuentan como "papa/arroz", no como verdura). */
const STARCHY = new Set(["potato", "yellow_potato", "sweet_potato", "yuca", "olluco", "corn"]);
/** Frutas que se usan como condimento (jugo de limón) o son casi pura grasa. */
const NOT_FRUIT = new Set(["lime", "lemon", "coconut"]);

/** Una porción con más aceite que esto se marca. */
export const HIGH_OIL_G = 15;

const isVeg = (f: ReviewFood) => f.category === "produce" && !STARCHY.has(f.key ?? "");
const isFruit = (f: ReviewFood) => (f.category === "fruit" && !NOT_FRUIT.has(f.key ?? "")) || f.key === "fruit_pulp";

export type MealFacts = {
  id: string;
  date: string;
  slot: MealSlot;
  status: MealStatus;
  name: string;
  dishKey: string;
  /** Cuenta para el día (planificada o hecha); las propuestas van aparte. */
  counted: boolean;
  /** kcal de una porción estándar; null = sin dato. */
  kcal: number | null;
  /** Falta el dato de algún ingrediente: es un mínimo. */
  approx: boolean;
  macros: Macros | null;
  /** Micros de una porción (solo las claves con dato); null = sin ningún dato. */
  micros: Micros | null;
  /** true si todos los ingredientes obligatorios tienen micros. */
  microsComplete: boolean;
  /** Gramos de verdura y fruta en una porción; null si no se sabe (sin ingredientes). */
  vegG: number | null;
  fruitG: number | null;
  oilG: number | null;
  sugarG: number | null;
  ultra: string[];
  fried: boolean;
  /** Porciones que se cocinan (receta × multiplicador). */
  cooked: number | null;
};

const r0 = (n: number) => Math.round(n);
const r1 = (n: number) => Math.round(n * 10) / 10;

/** Cifras de una porción estándar de una comida. */
export function mealFacts(m: ReviewMeal, locale: "es" | "en"): MealFacts {
  const name = (locale === "en" ? m.name_en : m.name_es) || m.name_es || m.name_en;
  const base = {
    id: m.id, date: m.date, slot: m.slot, status: m.status, name, dishKey: m.dishKey,
    counted: m.status === "planned" || m.status === "completed",
  };
  const mandatory = m.items.filter((i) => !i.optional);
  const ultra = [...new Set(mandatory.filter((i) => ULTRA.has(i.food.key ?? "")).map((i) => (locale === "en" ? i.food.name_en : i.food.name_es)))];
  const fried = FRIED_NAME.test(m.name_es) || FRIED_NAME.test(m.name_en) || mandatory.some((i) => FRIED_FOODS.has(i.food.key ?? ""));

  if (!m.servings || !m.items.length) {
    const kcal = m.kcalManual && m.kcalManual > 0 ? m.kcalManual : null;
    return { ...base, kcal, approx: false, macros: null, micros: null, microsComplete: false, vegG: null, fruitG: null, oilG: null, sugarG: null, ultra, fried, cooked: null };
  }
  const servings = Math.max(1, m.servings);
  const k = kcalPerServing(m.items, servings);
  const mac = macrosPerServing(m.items, servings);
  const mic = microsPerServing(m.items, servings);
  const grams = (pred: (f: ReviewFood) => boolean) => {
    let g = 0;
    for (const i of mandatory) {
      if (!pred(i.food) || i.quantity == null || i.unit == null) continue;
      g += toGrams(i.food, i.quantity, i.unit) ?? 0;
    }
    return r0(g / servings);
  };
  return {
    ...base,
    kcal: k.kcal > 0 ? k.kcal : null,
    approx: !k.complete,
    macros: mac.complete ? { protein: mac.protein, carbs: mac.carbs, fat: mac.fat } : null,
    micros: Object.keys(mic.micros).length ? mic.micros : null,
    microsComplete: mic.missing === 0 && mandatory.length > 0,
    vegG: grams(isVeg),
    fruitG: grams(isFruit),
    oilG: grams((f) => OILS.has(f.key ?? "")),
    sugarG: grams((f) => ADDED_SUGAR.has(f.key ?? "")),
    ultra,
    fried,
    cooked: r1(servings * (m.scale > 0 ? m.scale : 1)),
  };
}

// ───────────────────────────────────────────── Resumen ──────────────────────────────────────────

/** Gramos diarios de verdura + fruta de referencia (OMS: 400 g en adultos; menos en niños). */
export function vegFruitTarget(years: number | null): number {
  if (years == null || years >= 11) return 400;
  if (years >= 4) return 250;
  return 150;
}

export type MicroStatus = "ok" | "low" | "over" | "unknown";

export type MemberMeal = {
  slot: MealSlot;
  name: string;
  /** Porción sugerida por la app (¼ a 2). */
  portion: number;
  kcal: number;
  /** kcal que le tocan en esa comida según su meta. */
  target: number;
  /** (kcal − target) / target, en %. Solo se informa si pasa de ±25 %. */
  diffPct: number;
};

export type MemberDay = {
  date: string;
  /** Comidas que cuentan ese día (con o sin dato). */
  meals: number;
  kcal: number;
  /** % de su meta diaria; null sin meta. */
  pct: number | null;
  /** Comidas sin dato de kcal (no suman). */
  unknownMeals: number;
  protein: number | null;
  carbs: number | null;
  fat: number | null;
  /** Falta el dato de macros de alguna comida: los macros son un mínimo. */
  macrosPartial: boolean;
  vegFruitG: number | null;
  sodiumMg: number | null;
  sodiumPartial: boolean;
  /** Comidas donde su porción queda lejos de lo que le toca (> ±25 %), aun ajustando la porción. */
  offMeals: MemberMeal[];
};

export type MemberSummary = Omit<ReviewMember, "macros" | "micros"> & {
  targets: { kcal: number | null; protein: number | null; carbs: number | null; fat: number | null; vegFruitG: number };
  /** Promedios en los días con comidas planificadas; null si no hay meta o datos. */
  avg: {
    kcal: number | null;
    kcalPct: number | null;
    protein: number | null;
    proteinPct: number | null;
    carbs: number | null;
    carbsPct: number | null;
    fat: number | null;
    fatPct: number | null;
    vegFruitG: number | null;
    vegFruitPct: number | null;
  };
  daysOver: string[];
  daysUnder: string[];
  micros: { key: MicroKey; pct: number | null; status: MicroStatus; partial: boolean; limit: boolean }[];
  days: MemberDay[];
};

export type DaySummary = {
  date: string;
  weekday: string;
  /** Franjas que la familia usa y no tienen ninguna comida planificada ni hecha. */
  missingSlots: MealSlot[];
  meals: {
    slot: MealSlot;
    name: string;
    status: MealStatus;
    kcal: number | null;
    approx: boolean;
    protein: number | null;
    vegFruitG: number | null;
    oilG: number | null;
    sugarG: number | null;
    ultra: string[];
    fried: boolean;
    highOil: boolean;
    /** Porciones que se cocinan vs. las que suma la familia (si no alcanza). */
    cooked: number | null;
    needed: number | null;
  }[];
  /** Propuestas pendientes de aprobar (no cuentan para las cifras). */
  proposed: { slot: MealSlot; name: string }[];
};

export type PlanSummary = {
  from: string;
  to: string;
  today: string;
  mealsPerDay: number;
  slots: MealSlot[];
  viewer: { isParent: boolean };
  members: MemberSummary[];
  days: DaySummary[];
  family: {
    countedMeals: number;
    proposedMeals: number;
    mealsWithoutKcal: number;
    emptyDays: string[];
    daysMissingMeals: number;
    /** Platos que se repiten 3+ veces o dos veces el mismo día. */
    repeats: { name: string; count: number; dates: string[] }[];
    distinctDishes: number;
    /** Días con comidas pero sin verdura. */
    daysWithoutVeg: string[];
    daysWithoutFruit: string[];
    friedMeals: number;
    ultraMeals: number;
    highOilMeals: number;
  };
};

const pct = (v: number | null, t: number | null) => (v == null || !t ? null : r0((v / t) * 100));
const avgOf = (vals: number[]) => (vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null);

/**
 * Resumen precalculado del plan: por día (comidas, faltantes, propuestas) y por persona (kcal de SU porción,
 * macros, micros, verduras), más señales de la familia (repeticiones, frituras, ultraprocesados).
 * Lo que no se sabe queda null / "unknown": nunca se toma como 0.
 */
export function summarizePlan(args: {
  dates: string[];
  today: string;
  slots: MealSlot[];
  mealsPerDay: number;
  members: ReviewMember[];
  meals: ReviewMeal[];
  locale: "es" | "en";
  viewer: { isParent: boolean };
}): PlanSummary {
  const { dates, slots, mealsPerDay, members, locale } = args;
  const inRange = new Set(dates);
  const facts = args.meals.filter((m) => inRange.has(m.date)).map((m) => mealFacts(m, locale));
  const weekday = new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "short", timeZone: "UTC" });

  const countedOn = (date: string) => facts.filter((f) => f.date === date && f.counted);
  const siblings = (f: MealFacts) => facts.filter((o) => o.counted && o.date === f.date && o.slot === f.slot).length || 1;
  const portionOf = (m: ReviewMember, f: MealFacts) =>
    m.kcal != null && f.kcal ? portionFor(m.kcal, slotShare(f.slot, mealsPerDay) / siblings(f), f.kcal) : null;

  // ── Días (nivel familia)
  const days: DaySummary[] = dates.map((date) => {
    const counted = countedOn(date);
    const used = new Set(counted.map((f) => f.slot));
    return {
      date,
      weekday: weekday.format(parseDate(date)),
      missingSlots: slots.filter((s) => !used.has(s)),
      meals: counted
        .sort((a, b) => slots.indexOf(a.slot) - slots.indexOf(b.slot))
        .map((f) => {
          const needed = members.reduce((s, m) => s + (portionOf(m, f)?.portion ?? 0), 0);
          return {
            slot: f.slot,
            name: f.name,
            status: f.status,
            kcal: f.kcal,
            approx: f.approx,
            protein: f.macros?.protein ?? null,
            vegFruitG: f.vegG == null ? null : f.vegG + (f.fruitG ?? 0),
            oilG: f.oilG,
            sugarG: f.sugarG,
            ultra: f.ultra,
            fried: f.fried,
            highOil: (f.oilG ?? 0) >= HIGH_OIL_G,
            cooked: f.cooked,
            // Solo un padre ve a todos: con menos personas la suma no dice si alcanza.
            needed: args.viewer.isParent && f.cooked != null && needed > f.cooked + 0.01 ? needed : null,
          };
        }),
      proposed: facts.filter((f) => f.date === date && f.status === "proposed").map((f) => ({ slot: f.slot, name: f.name })),
    };
  });

  // ── Personas
  const memberSummaries: MemberSummary[] = members.map((m) => {
    const memberDays: MemberDay[] = dates.map((date) => {
      const counted = countedOn(date);
      let kcal = 0;
      let unknownMeals = 0;
      let macrosPartial = false;
      const mac = { protein: 0, carbs: 0, fat: 0 };
      let veg = 0;
      let vegKnown = false;
      let sodium: number | null = null;
      let sodiumPartial = false;
      const offMeals: MemberMeal[] = [];
      for (const f of counted) {
        const p = portionOf(m, f);
        if (!p) {
          if (!f.kcal) unknownMeals++;
          continue;
        }
        kcal += p.kcal;
        if (f.macros) {
          mac.protein += f.macros.protein * p.portion;
          mac.carbs += f.macros.carbs * p.portion;
          mac.fat += f.macros.fat * p.portion;
        } else macrosPartial = true;
        if (f.vegG != null) {
          veg += (f.vegG + (f.fruitG ?? 0)) * p.portion;
          vegKnown = true;
        }
        const na = f.micros?.sodium;
        if (na != null) sodium = (sodium ?? 0) + na * p.portion;
        if (na == null || !f.microsComplete) sodiumPartial = true;
        const target = m.kcal! * (slotShare(f.slot, mealsPerDay) / siblings(f));
        const diff = (p.kcal - target) / target;
        if (Math.abs(diff) > 0.25) offMeals.push({ slot: f.slot, name: f.name, portion: p.portion, kcal: p.kcal, target: r0(target), diffPct: r0(diff * 100) });
      }
      const any = counted.length > 0 && kcal > 0;
      return {
        date,
        meals: counted.length,
        kcal: r0(kcal),
        pct: any ? pct(kcal, m.kcal) : null,
        unknownMeals,
        protein: any ? r0(mac.protein) : null,
        carbs: any ? r0(mac.carbs) : null,
        fat: any ? r0(mac.fat) : null,
        macrosPartial,
        vegFruitG: vegKnown ? r0(veg) : null,
        sodiumMg: sodium == null ? null : r0(sodium),
        sodiumPartial,
        offMeals,
      };
    });

    const planned = memberDays.filter((d) => d.pct != null);
    const vegTarget = vegFruitTarget(yearsOfBand(m.band));
    const avgKcal = avgOf(planned.map((d) => d.kcal));
    const avgMacro = (k: "protein" | "carbs" | "fat") => avgOf(planned.flatMap((d) => (d[k] != null ? [d[k]!] : [])));
    const ap = avgMacro("protein");
    const ac = avgMacro("carbs");
    const af = avgMacro("fat");
    const avgVeg = avgOf(planned.flatMap((d) => (d.vegFruitG != null ? [d.vegFruitG] : [])));

    // Micros: promedio de los días planificados; "partial" = a alguna comida le falta el dato (es un mínimo).
    const micros = MICROS.map(({ key, limit }) => {
      const vals: number[] = [];
      let partial = false;
      for (const d of planned) {
        let sum: number | null = null;
        for (const f of countedOn(d.date)) {
          const p = portionOf(m, f);
          if (!p) continue;
          const v = f.micros?.[key];
          if (v != null) sum = (sum ?? 0) + v * p.portion;
          if (v == null || !f.microsComplete) partial = true;
        }
        if (sum != null) vals.push(sum);
      }
      const target = m.micros?.[key] ?? null;
      const avg = avgOf(vals);
      const p = pct(avg, target);
      let status: MicroStatus = "unknown";
      if (p != null) {
        if (limit) status = p > 100 ? "over" : partial ? "unknown" : "ok";
        else status = p >= 90 ? "ok" : partial ? "unknown" : "low";
      }
      return { key, pct: p, status, partial: partial || vals.length < planned.length, limit: !!limit };
    });

    const { macros: targetsMacros, micros: _unused, ...rest } = m;
    void _unused;
    return {
      ...rest,
      targets: {
        kcal: m.kcal,
        protein: targetsMacros?.protein ?? null,
        carbs: targetsMacros?.carbs ?? null,
        fat: targetsMacros?.fat ?? null,
        vegFruitG: vegTarget,
      },
      avg: {
        kcal: avgKcal == null ? null : r0(avgKcal),
        kcalPct: pct(avgKcal, m.kcal),
        protein: ap == null ? null : r0(ap),
        proteinPct: pct(ap, targetsMacros?.protein ?? null),
        carbs: ac == null ? null : r0(ac),
        carbsPct: pct(ac, targetsMacros?.carbs ?? null),
        fat: af == null ? null : r0(af),
        fatPct: pct(af, targetsMacros?.fat ?? null),
        vegFruitG: avgVeg == null ? null : r0(avgVeg),
        vegFruitPct: pct(avgVeg, vegTarget),
      },
      daysOver: planned.filter((d) => d.pct! > 110).map((d) => d.date),
      daysUnder: planned.filter((d) => d.pct! < 90).map((d) => d.date),
      micros,
      days: memberDays,
    };
  });

  // ── Familia
  const counted = facts.filter((f) => f.counted);
  const byDish = new Map<string, { name: string; dates: string[] }>();
  for (const f of counted) {
    const e = byDish.get(f.dishKey) ?? { name: f.name, dates: [] };
    e.dates.push(f.date);
    byDish.set(f.dishKey, e);
  }
  const repeats = [...byDish.values()]
    .filter((e) => e.dates.length >= 3 || new Set(e.dates).size < e.dates.length)
    .map((e) => ({ name: e.name, count: e.dates.length, dates: [...e.dates].sort() }))
    .sort((a, b) => b.count - a.count);
  const withMeals = days.filter((d) => d.meals.length > 0);
  const known = (d: DaySummary) => countedOn(d.date).every((f) => f.vegG != null);

  return {
    from: dates[0],
    to: dates[dates.length - 1],
    today: args.today,
    mealsPerDay,
    slots,
    viewer: args.viewer,
    members: memberSummaries,
    days,
    family: {
      countedMeals: counted.length,
      proposedMeals: facts.filter((f) => f.status === "proposed").length,
      mealsWithoutKcal: counted.filter((f) => !f.kcal).length,
      emptyDays: days.filter((d) => !d.meals.length).map((d) => d.date),
      daysMissingMeals: days.filter((d) => d.missingSlots.length > 0).length,
      repeats,
      distinctDishes: byDish.size,
      daysWithoutVeg: withMeals.filter((d) => known(d) && countedOn(d.date).every((f) => !f.vegG)).map((d) => d.date),
      daysWithoutFruit: withMeals.filter((d) => known(d) && countedOn(d.date).every((f) => !f.fruitG)).map((d) => d.date),
      friedMeals: counted.filter((f) => f.fried).length,
      ultraMeals: counted.filter((f) => f.ultra.length > 0).length,
      highOilMeals: counted.filter((f) => (f.oilG ?? 0) >= HIGH_OIL_G).length,
    },
  };
}

/** Edad representativa de un tramo (solo para la referencia de verduras). */
function yearsOfBand(band: AgeBand | null): number | null {
  switch (band) {
    case "infant":
      return 0;
    case "toddler":
      return 2;
    case "child":
      return 8;
    case "teen":
      return 15;
    case "adult":
    case "senior":
      return 30;
    default:
      return null;
  }
}

// ───────────────────────────────────────── Lo que va al modelo ───────────────────────────────────

/**
 * Resumen compacto para el prompt: solo cifras ya calculadas, sin ids ni datos que no necesita.
 * Las personas van con su clave corta, primer nombre, tramo de edad y metas (nunca peso ni meta en kg).
 */
export function promptData(s: PlanSummary) {
  const drop = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v != null && v !== false && !(Array.isArray(v) && !v.length)));
  return {
    range: { from: s.from, to: s.to, today: s.today, mealsPerDay: s.mealsPerDay, slots: s.slots },
    viewerIsParent: s.viewer.isParent,
    people: s.members.map((m) => ({
      key: m.key,
      name: m.name,
      isViewer: m.isViewer,
      ageBand: m.band ?? "unknown",
      minor: m.minor,
      goal: m.goal ?? (m.isViewer ? "unknown" : "private_or_unknown"),
      dataState: m.state,
      staleWeighIn: m.stale || undefined,
      targetsPerDay: m.targets,
      avgPerPlannedDay: m.avg,
      daysOver110pct: m.daysOver,
      daysUnder90pct: m.daysUnder,
      // Sin ningún dato de micros se dice una vez (ahorra tokens y evita que el modelo especule).
      micros: m.micros.every((x) => x.pct == null)
        ? "no_data"
        : m.micros.map((x) => drop({ key: x.key, pctOfTarget: x.pct, status: x.status, partialData: x.partial, isLimit: x.limit })),
      days: m.days
        .filter((d) => d.meals > 0)
        .map((d) =>
          drop({
            date: d.date,
            kcal: d.kcal,
            pctOfTarget: d.pct,
            mealsWithoutKcal: d.unknownMeals || null,
            protein: d.protein,
            carbs: d.carbs,
            fat: d.fat,
            macrosPartial: d.macrosPartial,
            vegFruitG: d.vegFruitG,
            sodiumMg: d.sodiumMg,
            sodiumPartial: d.sodiumMg != null && d.sodiumPartial,
            mealsOffTarget: d.offMeals,
          }),
        ),
    })),
    days: s.days.map((d) =>
      drop({
        date: d.date,
        weekday: d.weekday,
        missingSlots: d.missingSlots,
        meals: d.meals.map((m) =>
          drop({
            slot: m.slot,
            name: m.name,
            done: m.status === "completed",
            kcalPerStdServing: m.kcal,
            kcalIsMinimum: m.approx,
            proteinG: m.protein,
            vegFruitG: m.vegFruitG,
            oilG: m.oilG,
            addedSugarG: m.sugarG || null,
            ultraProcessed: m.ultra,
            fried: m.fried,
            highOil: m.highOil,
            cookedServings: m.needed != null ? m.cooked : null,
            neededServings: m.needed,
          }),
        ),
        proposedNotCounted: d.proposed,
      }),
    ),
    family: s.family,
  };
}

const GRADES = ["A", "B", "C", "D", "E"] as const;
export const ACTIONS = ["swap", "add", "remove", "reduce", "increase", "portion", "other"] as const;
export const PRIORITIES = ["high", "medium", "low"] as const;

/** JSON Schema de la respuesta (para `response_format`). */
export const REVIEW_SCHEMA = {
  type: "object",
  properties: {
    grade: { type: "string", enum: [...GRADES], description: "Nota del plan: A excelente, B bien, C regular, D mal, E muy mal." },
    grade_reason: { type: "string", description: "Por qué esa nota, en 1–2 frases con datos concretos." },
    summary: { type: "string", description: "Veredicto honesto en 2–4 frases." },
    good: { type: "array", items: { type: "string" }, description: "Lo que está bien (0–4), concreto. Vacío si no hay nada destacable." },
    problems: { type: "array", items: { type: "string" }, description: "Lo que está mal (0–6), con día, comida, persona y cifra." },
    members: {
      type: "array",
      description: "Una entrada por persona de 'people' (misma key).",
      items: {
        type: "object",
        properties: {
          key: { type: "string" },
          verdict: { type: "string", description: "1–2 frases sobre cómo le queda el plan frente a SU meta." },
          risks: { type: "array", items: { type: "string" }, description: "Riesgos concretos para esta persona (0–3)." },
          tips: { type: "array", items: { type: "string" }, description: "Ajustes concretos para esta persona (0–3)." },
        },
        required: ["key", "verdict", "risks", "tips"],
      },
    },
    days: {
      type: "array",
      description: "Solo los días con problemas.",
      items: {
        type: "object",
        properties: { date: { type: "string", description: "YYYY-MM-DD" }, issues: { type: "array", items: { type: "string" } } },
        required: ["date", "issues"],
      },
    },
    recommendations: {
      type: "array",
      description: "3–7 recomendaciones priorizadas (la más importante primero), accionables.",
      items: {
        type: "object",
        properties: {
          priority: { type: "string", enum: [...PRIORITIES] },
          text: { type: "string", description: "Qué hacer, concreto (ej. 'Cambia el arroz chaufa del martes en la cena por un pescado a la plancha con ensalada')." },
          why: { type: ["string", "null"], description: "El dato que lo justifica." },
          date: { type: ["string", "null"], description: "YYYY-MM-DD si apunta a una comida o día concreto." },
          slot: { type: ["string", "null"], description: "Franja si apunta a una comida concreta." },
          action: { type: ["string", "null"], enum: [...ACTIONS, null] },
        },
        required: ["priority", "text"],
      },
    },
    disclaimer: { type: "string", description: "1 frase: es orientativo, no reemplaza a un profesional." },
  },
  required: ["grade", "grade_reason", "summary", "good", "problems", "members", "days", "recommendations", "disclaimer"],
};

const str = (max: number) => z.string().transform((s) => s.trim().slice(0, max));
const list = (max: number, len: number) => z.array(z.unknown()).catch([]).transform((a) => a.flatMap((x) => (typeof x === "string" && x.trim() ? [x.trim().slice(0, len)] : [])).slice(0, max));

export const RawReviewSchema = z.object({
  grade: z.string().catch(""),
  grade_reason: z.string().catch(""),
  summary: z.string().catch(""),
  good: list(4, 300),
  problems: list(6, 400),
  members: z
    .array(z.object({ key: z.string(), verdict: z.string().catch(""), risks: list(3, 300), tips: list(3, 300) }))
    .catch([]),
  days: z.array(z.object({ date: z.string(), issues: list(4, 300) })).catch([]),
  recommendations: z
    .array(
      z.object({
        priority: z.string().catch("medium"),
        text: z.string().catch(""),
        why: z.string().nullish().catch(null),
        date: z.string().nullish().catch(null),
        slot: z.string().nullish().catch(null),
        action: z.string().nullish().catch(null),
      }),
    )
    .catch([]),
  disclaimer: z.string().catch(""),
});

/** Revisión ya validada: lo que ve el cliente. */
export const ReviewSchema = z.object({
  grade: z.enum(GRADES),
  gradeReason: str(400),
  summary: str(800),
  good: z.array(str(300)).max(4),
  problems: z.array(str(400)).max(6),
  members: z.array(z.object({ key: z.string().max(8), verdict: str(400), risks: z.array(str(300)).max(3), tips: z.array(str(300)).max(3) })).max(12),
  days: z.array(z.object({ date: z.string().refine(isValidDate), issues: z.array(str(300)).max(4) })).max(14),
  recommendations: z
    .array(
      z.object({
        priority: z.enum(PRIORITIES),
        text: str(400),
        why: str(300).nullable(),
        date: z.string().refine(isValidDate).nullable(),
        slot: z.string().max(20).nullable(),
        action: z.enum(ACTIONS).nullable(),
      }),
    )
    .max(8),
  disclaimer: str(300),
});
export type PlanReview = z.infer<typeof ReviewSchema>;

/**
 * Valida la respuesta del modelo contra el resumen: solo personas que están en la revisión (un hijo
 * nunca recibe secciones de otros), solo días del rango y franjas que la familia usa. Lanza si no
 * sirve (sin veredicto o sin nota).
 */
export function sanitizeReview(raw: unknown, s: PlanSummary): PlanReview {
  const r = RawReviewSchema.parse(raw ?? {});
  const grade = r.grade.trim().toUpperCase().charAt(0);
  if (!(GRADES as readonly string[]).includes(grade) || !r.summary.trim()) throw new Error("invalid review");
  const keys = new Set(s.members.map((m) => m.key));
  const dates = new Set(s.days.map((d) => d.date));
  const slots = new Set<string>(s.slots);
  const clip = (t: string | null | undefined, n: number) => (t ?? "").trim().slice(0, n);
  const seen = new Set<string>();
  const order = { high: 0, medium: 1, low: 2 } as const;

  return ReviewSchema.parse({
    grade,
    gradeReason: clip(r.grade_reason, 400),
    summary: clip(r.summary, 800),
    good: r.good,
    problems: r.problems,
    members: r.members
      .filter((m) => keys.has(m.key) && !seen.has(m.key) && (seen.add(m.key), true))
      .map((m) => ({ key: m.key, verdict: clip(m.verdict, 400), risks: m.risks, tips: m.tips })),
    days: r.days
      .filter((d) => dates.has(d.date) && d.issues.length)
      .slice(0, 14),
    recommendations: r.recommendations
      .filter((x) => x.text.trim())
      .map((x) => {
        const date = x.date && dates.has(x.date) ? x.date : null;
        return {
          priority: (PRIORITIES as readonly string[]).includes(x.priority) ? (x.priority as (typeof PRIORITIES)[number]) : "medium",
          text: clip(x.text, 400),
          why: x.why?.trim() ? clip(x.why, 300) : null,
          date,
          slot: date && x.slot && slots.has(x.slot) ? x.slot : null,
          action: x.action && (ACTIONS as readonly string[]).includes(x.action) ? (x.action as (typeof ACTIONS)[number]) : null,
        };
      })
      .sort((a, b) => order[a.priority] - order[b.priority])
      .slice(0, 8),
    disclaimer: clip(r.disclaimer, 300),
  });
}

/** Respuesta de POST /api/plan-review con `kind: "review"`. */
export type PlanReviewResponse =
  | { ok: true; review: PlanReview | null; summary: PlanSummary }
  | { ok: false; error: "unauthorized" | "invalid" | "no_ai" | "rate_limited" | "failed" };

/** Eventos de la respuesta en streaming a una pregunta de seguimiento (NDJSON, uno por línea). */
export type PlanAskEvent = { type: "text"; text: string } | { type: "done" } | { type: "error" };

// ───────────────────────────────────────────── Prompts ──────────────────────────────────────────

const lang = (locale: "es" | "en") => (locale === "en" ? "inglés" : "español de Perú (cercano, tuteando)");

const RULES = `# Honestidad (lo más importante)
- Sé brutalmente honesto pero amable: si el plan está mal, dilo claro. Nada de halagos, relleno ni frases genéricas ("come balanceado", "toma agua").
- Cada crítica con su dato concreto del resumen: día, comida, persona, cifra y %. Ej.: "El martes la cena aporta 1100 kcal a Ana, 45 % más de lo que le toca".
- USA SOLO las cifras del resumen (ya están calculadas): no hagas cuentas ni inventes números. Si un dato falta ("unknown", null, "partialData", "kcalIsMinimum"), dilo y NO concluyas que hay déficit por eso.
- Si algo está bien, dilo en una línea y sigue con lo que hay que mejorar.

# Cómo leer el resumen
- Las kcal y macros de cada persona son las de SU porción (la app reparte las kcal del día por comida y ajusta la porción de cada uno entre ¼ y 2 porciones estándar). "mealsOffTarget" = comidas donde ni ajustando la porción le queda bien (muy densas o muy ligeras).
- "pctOfTarget" 90–110 % está bien. "missingSlots" = franjas sin comida: el día queda incompleto y bajo en kcal por eso (dilo así, no como "come poco").
- "proposedNotCounted" son propuestas sin aprobar: no cuentan en las cifras; puedes comentarlas.
- Micros: "low" = no llega con datos completos; "unknown" = faltan datos (no afirmes déficit); "over" en sodio = se pasa del límite. Si es "no_data" o casi todo es "unknown", di en una frase que faltan datos de vitaminas y minerales y no opines de ellos.
- "repeats" = platos repetidos 3+ veces o dos veces el mismo día. Repetir no es malo en sí (mucha gente repite a propósito); critícalo solo si empobrece la variedad (pocas fuentes de proteína, sin verduras, mucha fritura).
- "vegFruitG": gramos de verdura y fruta (referencia OMS ~400 g/día en adultos). "highOil" = ≥ 15 g de aceite o grasa por porción. "ultraProcessed" = ingredientes ultraprocesados.

# Personas y metas
- "goal": "lose" / "maintain" / "gain" = meta de peso de quien mira ("unknown" = no definió meta); "growth" = menor de edad; "private_or_unknown" = otro adulto: evalúalo SOLO frente a sus kcal y macros; no especules sobre su meta ni su cuerpo.
- NUNCA menciones el peso, la estatura ni el IMC de nadie (no los tienes).
- REGLA DURA: a un menor (minor: true) o a quien no se le conoce la edad NUNCA le recomiendes bajar de peso, déficit, comer menos para adelgazar, ayunos ni restricciones. Para ellos: crecimiento, energía suficiente, proteína, calcio, hierro, verduras y hábitos.
- Para quien quiere bajar: proteína alta, saciedad, menos frituras y azúcar; no por debajo de su meta de kcal. Para subir: densidad energética de calidad.
- Si una persona no tiene meta ("dataState" distinto de "ok"), dilo en su sección y sugiere completar sus datos en Peso.
# Seguridad
- No diagnostiques ni hables de enfermedades; no indiques suplementos ni dosis; nunca recomiendes menos de 1200 kcal al día ni eliminar grupos de alimentos.
- Es orientativo: no reemplaza a un nutricionista ni a un médico.`;

/** Prompt de la revisión. Si quien mira es un hijo, solo su sección + comentarios de la familia. */
export function reviewSystemPrompt(locale: "es" | "en", s: PlanSummary) {
  const viewer = s.members.find((m) => m.isViewer);
  return `# Rol
Eres un nutricionista experto y honesto. Revisas el plan de comidas de una familia en una app de planificación y das tu opinión sincera, con una nota y recomendaciones que se puedan hacer YA.

# Idioma
Responde SIEMPRE en ${lang(locale)}. Textos cortos y directos. Nombra los días por su día de la semana ("el martes"), no por la fecha.

${RULES}

# Quién mira
- Quien pide la revisión es ${viewer ? `${viewer.name} (key ${viewer.key})` : "un integrante"}${s.viewer.isParent ? ", madre/padre de la familia" : ""}.
${s.viewer.isParent ? "- Incluye una sección en \"members\" para cada persona de \"people\"." : "- Es un hijo/a: \"members\" solo tiene su propia sección. Los comentarios de la familia van en general, sin hablar de otras personas."}

# Qué devolver (JSON)
- "grade": A (excelente, casi nada que cambiar) · B (bien, detalles) · C (regular: varios problemas) · D (mal: problemas serios o días muy incompletos) · E (muy mal o casi vacío). Sé exigente: una A es rara.
- "grade_reason", "summary", "good", "problems", "members" (por persona), "days" (solo días con problemas), "recommendations" (3–7, la más importante primero, con "date"/"slot" cuando apunte a una comida; "action": swap = cambiar el plato, add = agregar algo (ej. una verdura o fruta), remove, reduce (ej. aceite, porción), increase, portion, other), "disclaimer".
- Las recomendaciones son acciones concretas: "cambia X por Y el día Z", "agrega una ensalada al almuerzo del jueves", "usa 1 cucharada de aceite en vez de 3". Nada genérico.`;
}

export function reviewUserMessage(s: PlanSummary, locale: "es" | "en") {
  const ask = locale === "en" ? "What do you honestly think of my plan?" : "¿Qué opinas, con total honestidad, de mi plan?";
  return `Resumen del plan (cifras calculadas por la app):\n${JSON.stringify(promptData(s))}\n\n${ask}`;
}

/** Prompt de las preguntas de seguimiento: mismo contexto + la revisión que ya se mostró. */
export function followUpSystemPrompt(locale: "es" | "en", s: PlanSummary, review: PlanReview) {
  return `${reviewSystemPrompt(locale, s).split("# Qué devolver (JSON)")[0]}
# Ahora
Ya le diste esta revisión (JSON):
${JSON.stringify(review)}

Responde sus preguntas de seguimiento sobre el plan y la revisión: en texto plano breve (2–6 frases; puedes usar **negrita** y listas con "- "), con los datos del resumen y sin repetir toda la revisión. Mantén la honestidad y las reglas de arriba. Si pide algo que no es de comida o salud, dilo en una frase y vuelve al plan.

Resumen del plan (cifras calculadas por la app):
${JSON.stringify(promptData(s))}`;
}

// ───────────────────────────────────────────── Utilidades ─────────────────────────────────────────

/**
 * Separa en vivo el razonamiento que algunos modelos escriben al principio entre <think>…</think>:
 * `push` devuelve solo el texto visible nuevo.
 */
export function thinkFilter() {
  let raw = "";
  let sent = 0;
  return {
    push(delta: string): string {
      raw += delta;
      const t = raw.trimStart();
      let visible: string;
      if (t.startsWith("<think>")) {
        const end = t.indexOf("</think>");
        if (end < 0) return "";
        visible = t.slice(end + 8).replace(/^\s+/, "");
      } else if ("<think>".startsWith(t)) return "";
      else visible = raw;
      const out = visible.slice(sent);
      sent = visible.length;
      return out;
    },
  };
}

/**
 * Límite simple de pedidos por usuario en una ventana de tiempo (en memoria de la instancia: frena el
 * abuso y el gasto accidental, no es un límite exacto entre instancias). Devuelve false si se pasa.
 */
export function takeToken(store: Map<string, number[]>, key: string, limit: number, windowMs: number, now = Date.now()): boolean {
  const recent = (store.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= limit) {
    store.set(key, recent);
    return false;
  }
  recent.push(now);
  store.set(key, recent);
  if (store.size > 5000) for (const [k, v] of store) if (!v.some((t) => now - t < windowMs)) store.delete(k);
  return true;
}
