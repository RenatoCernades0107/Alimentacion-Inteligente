import { describe, expect, it } from "vitest";
import {
  followUpSystemPrompt, mealFacts, promptData, rangeDates, reviewMembers, reviewSystemPrompt, sanitizeReview, summarizePlan, takeToken, thinkFilter,
  type MemberInput, type ReviewFood, type ReviewMeal,
} from "./plan-review";
import type { MealSlot } from "./types";

const food = (key: string, category: string, extra: Partial<ReviewFood> = {}): ReviewFood => ({
  key, category, name_es: key, name_en: key, kcal_100g: 100, g_per_unit: 100, g_per_ml: 1, protein_100g: 10, carbs_100g: 10, fat_100g: 2, micros_100g: null, ...extra,
});

const CHICKEN = food("chicken_breast", "meat", { kcal_100g: 120, protein_100g: 23, carbs_100g: 0, fat_100g: 2.6, micros_100g: { sodium: 50, iron: 0.4 } });
const RICE = food("rice", "grains", { kcal_100g: 360, protein_100g: 7, carbs_100g: 79, fat_100g: 0.6 });
const BROCCOLI = food("broccoli", "produce", { kcal_100g: 34, protein_100g: 2.8, carbs_100g: 7, fat_100g: 0.4, micros_100g: { sodium: 33, vit_c: 89 } });
const OIL = food("vegetable_oil", "basics", { kcal_100g: 884, protein_100g: 0, carbs_100g: 0, fat_100g: 100 });
const FRIES = food("french_fries", "frozen", { kcal_100g: 300, protein_100g: 3, carbs_100g: 40, fat_100g: 15 });
const POTATO = food("potato", "produce", { kcal_100g: 77, protein_100g: 2, carbs_100g: 17, fat_100g: 0.1 });

let n = 0;
function meal(date: string, slot: MealSlot, items: ReviewMeal["items"], extra: Partial<ReviewMeal> = {}): ReviewMeal {
  n++;
  return {
    id: `id${n}`, date, slot, status: "planned", name_es: `Plato ${n}`, name_en: `Dish ${n}`, dishKey: `r${n}`, servings: 2, scale: 1, kcalManual: null, items, ...extra,
  };
}
const it_ = (f: ReviewFood, g: number, optional = false) => ({ quantity: g, unit: "g" as const, optional, food: f });

const ADULT: MemberInput = { id: "me", kind: "profile", name: "Ana María", kcal: 2000, state: "ok", stale: false, years: 35, band: "adult", sex: "female", direction: "lose" };
const PARTNER: MemberInput = { id: "p2", kind: "profile", name: "Luis", kcal: 2600, state: "ok", stale: false, years: 40, band: "adult", sex: "male", direction: "lose" };
const KID: MemberInput = { id: "k1", kind: "profile", name: "Sofi", kcal: 1800, state: "ok", stale: false, years: 12, band: "child", sex: "female", direction: null };
const BABY: MemberInput = { id: "d1", kind: "dependent", name: "Leo", kcal: null, state: "incomplete", stale: false, years: null, band: null, sex: null, direction: null };

describe("rangeDates", () => {
  it("hoy, mañana, semana del día visto y próximos 7", () => {
    expect(rangeDates("today", "2026-12-20", "2026-12-13")).toEqual(["2026-12-13"]);
    expect(rangeDates("tomorrow", "2026-12-20", "2026-12-13")).toEqual(["2026-12-14"]);
    const week = rangeDates("week", "2026-12-17", "2026-12-13"); // jueves
    expect(week[0]).toBe("2026-12-14"); // lunes
    expect(week).toHaveLength(7);
    expect(rangeDates("next7", "2026-12-20", "2026-12-13")).toEqual(rangeDates("next7", "x", "2026-12-13"));
    expect(rangeDates("next7", "2026-12-20", "2026-12-13")[6]).toBe("2026-12-19");
  });
});

describe("reviewMembers (privacidad)", () => {
  it("un padre ve a todos, pero la meta de otro adulto no", () => {
    const m = reviewMembers([PARTNER, ADULT, KID, BABY], { userId: "me", isParent: true });
    expect(m.map((x) => x.name)).toEqual(["Ana", "Luis", "Sofi", "Leo"]);
    expect(m[0]).toMatchObject({ isViewer: true, goal: "lose", minor: false });
    expect(m[1]).toMatchObject({ isViewer: false, goal: null, minor: false });
    // Las metas de macros del otro adulto no delatan su meta (sin la proteína extra de "bajar").
    expect(m[1].macros!.protein).toBe(Math.round((2600 * 0.2) / 4));
    expect(m[0].macros!.protein).toBe(Math.round((2000 * 0.25) / 4));
    expect(m[2]).toMatchObject({ goal: "growth", minor: true });
    // Dependiente sin edad: se trata como menor.
    expect(m[3]).toMatchObject({ goal: "growth", minor: true, kcal: null });
  });

  it("un hijo solo se ve a sí mismo", () => {
    const m = reviewMembers([ADULT, PARTNER, KID], { userId: "k1", isParent: false });
    expect(m).toHaveLength(1);
    expect(m[0]).toMatchObject({ name: "Sofi", isViewer: true, goal: "growth", key: "m1" });
  });

  it("nunca hay datos de peso en lo que sale", () => {
    const json = JSON.stringify(reviewMembers([ADULT, PARTNER], { userId: "me", isParent: true }));
    expect(json).not.toMatch(/weight|kg|goalKg|height/i);
  });
});

describe("mealFacts", () => {
  it("calcula kcal por porción, verdura, aceite y frituras", () => {
    const f = mealFacts(meal("2026-12-14", "lunch", [it_(CHICKEN, 400), it_(BROCCOLI, 300), it_(OIL, 40), it_(POTATO, 400), it_(FRIES, 100, true)]), "es");
    expect(f.kcal).toBe(Math.round((480 + 102 + 353.6 + 308) / 2));
    expect(f.vegG).toBe(150); // la papa no cuenta como verdura
    expect(f.oilG).toBe(20);
    expect(f.fried).toBe(false); // las papas fritas opcionales no cuentan
    expect(f.macros).not.toBeNull();
  });

  it("detecta frituras por nombre o ingrediente y ultraprocesados", () => {
    const f = mealFacts(meal("2026-12-14", "dinner", [it_(FRIES, 300)], { name_es: "Lomo saltado", name_en: "Stir-fry" }), "es");
    expect(f.fried).toBe(true);
    expect(f.ultra).toEqual(["french_fries"]);
    expect(mealFacts(meal("2026-12-14", "dinner", [it_(RICE, 100)], { name_es: "Pollo frito", name_en: "Fried chicken" }), "es").fried).toBe(true);
  });

  it("los micros sin dato quedan desconocidos, no en 0", () => {
    const f = mealFacts(meal("2026-12-14", "lunch", [it_(RICE, 200), it_(CHICKEN, 200)]), "es");
    expect(f.micros).toEqual({ sodium: 50, iron: 0.4 });
    expect(f.microsComplete).toBe(false);
    const none = mealFacts(meal("2026-12-14", "lunch", [it_(RICE, 200)]), "es");
    expect(none.micros).toBeNull();
  });

  it("comida sin receta: kcal a mano y lo demás desconocido", () => {
    const f = mealFacts(meal("2026-12-14", "lunch", [], { servings: null, kcalManual: 650 }), "es");
    expect(f).toMatchObject({ kcal: 650, macros: null, micros: null, vegG: null });
  });
});

describe("summarizePlan", () => {
  const slots: MealSlot[] = ["breakfast", "lunch", "dinner"];
  const members = reviewMembers([ADULT, KID], { userId: "me", isParent: true });
  const heavy = (date: string) =>
    meal(date, "dinner", [it_(FRIES, 2400), it_(OIL, 60)], { name_es: "Salchipapa", name_en: "Salchipapa", dishKey: "salchipapa" });
  const lunch = (date: string) => meal(date, "lunch", [it_(CHICKEN, 300), it_(BROCCOLI, 300), it_(RICE, 150)], { dishKey: "pollo" });

  const s = summarizePlan({
    dates: ["2026-12-14", "2026-12-15", "2026-12-16"],
    today: "2026-12-14",
    slots,
    mealsPerDay: 3,
    members,
    meals: [
      lunch("2026-12-14"), heavy("2026-12-14"),
      lunch("2026-12-15"), heavy("2026-12-15"),
      heavy("2026-12-16"),
      meal("2026-12-16", "breakfast", [it_(RICE, 100)], { status: "proposed" }),
      meal("2026-12-16", "lunch", [it_(RICE, 100)], { status: "cancelled" }),
      meal("2026-12-20", "lunch", [it_(RICE, 100)]), // fuera del rango
    ],
    locale: "es",
    viewer: { isParent: true },
  });

  it("marca franjas faltantes, propuestas aparte y canceladas fuera", () => {
    expect(s.days[0].missingSlots).toEqual(["breakfast"]);
    expect(s.days[2].missingSlots).toEqual(["breakfast", "lunch"]);
    expect(s.days[2].proposed).toHaveLength(1);
    expect(s.family.countedMeals).toBe(5);
    expect(s.family.proposedMeals).toBe(1);
  });

  it("detecta repeticiones, frituras y mucho aceite", () => {
    expect(s.family.repeats[0]).toMatchObject({ name: "Salchipapa", count: 3 });
    expect(s.family.friedMeals).toBe(3);
    expect(s.family.ultraMeals).toBe(3);
    expect(s.family.highOilMeals).toBe(3);
    expect(s.family.daysWithoutVeg).toEqual(["2026-12-16"]);
  });

  it("kcal por persona con SU porción y comidas fuera de rango", () => {
    const me = s.members[0];
    const day = me.days[0];
    expect(day.kcal).toBeGreaterThan(0);
    expect(day.pct).toBe(Math.round((day.kcal / 2000) * 100));
    // La salchipapa es tan densa que ni con la porción mínima le queda bien.
    expect(day.offMeals.some((m) => m.slot === "dinner" && m.diffPct > 25)).toBe(true);
    expect(me.avg.kcalPct).not.toBeNull();
    expect(me.targets.vegFruitG).toBe(400);
  });

  it("micros sin datos completos: nunca 'low', a lo más 'unknown'", () => {
    const me = s.members[0];
    const vitD = me.micros.find((m) => m.key === "vit_d")!;
    expect(vitD.status).toBe("unknown");
    expect(vitD.pct).toBeNull();
    const vitC = me.micros.find((m) => m.key === "vit_c")!;
    expect(vitC.partial).toBe(true);
    expect(vitC.status === "ok" || vitC.status === "unknown").toBe(true);
  });

  it("lo que va al modelo no tiene ids ni pesos", () => {
    const json = JSON.stringify(promptData(s));
    expect(json).not.toMatch(/"id\d|weight|goalKg|"me"|"k1"/);
    expect(json).toContain('"goal":"lose"');
    expect(json).toContain('"goal":"growth"');
  });

  it("el prompt exige honestidad y prohíbe bajar de peso a menores", () => {
    const p = reviewSystemPrompt("es", s);
    expect(p).toMatch(/NUNCA le recomiendes bajar de peso/);
    expect(p).toMatch(/honest/i);
    expect(followUpSystemPrompt("en", s, sanitizeReview(validRaw(), s))).toMatch(/inglés/);
  });

  function validRaw() {
    return {
      grade: "d",
      grade_reason: "Mucha fritura.",
      summary: "Plan pesado.",
      good: ["Proteína en el almuerzo", 3, ""],
      problems: ["Salchipapa 3 veces"],
      members: [
        { key: "m1", verdict: "Te pasas.", risks: [], tips: ["Cambia la cena"] },
        { key: "m9", verdict: "intruso", risks: [], tips: [] },
        { key: "m1", verdict: "duplicado", risks: [], tips: [] },
      ],
      days: [{ date: "2026-12-14", issues: ["Cena muy pesada"] }, { date: "2027-01-01", issues: ["x"] }],
      recommendations: [
        { priority: "low", text: "Agrega fruta", date: null, slot: null, action: "add" },
        { priority: "high", text: "Cambia la salchipapa", date: "2026-12-15", slot: "dinner", action: "swap" },
        { priority: "urgent", text: "Fuera de rango", date: "2030-01-01", slot: "brunch", action: "explode" },
        { priority: "high", text: "  " },
      ],
      disclaimer: "Orientativo.",
    };
  }

  it("sanitizeReview filtra personas, días y franjas inválidas y ordena por prioridad", () => {
    const r = sanitizeReview(validRaw(), s);
    expect(r.grade).toBe("D");
    expect(r.good).toEqual(["Proteína en el almuerzo"]);
    expect(r.members.map((m) => m.key)).toEqual(["m1"]);
    expect(r.members[0].verdict).toBe("Te pasas.");
    expect(r.days.map((d) => d.date)).toEqual(["2026-12-14"]);
    expect(r.recommendations.map((x) => x.text)).toEqual(["Cambia la salchipapa", "Fuera de rango", "Agrega fruta"]);
    expect(r.recommendations[1]).toMatchObject({ priority: "medium", date: null, slot: null, action: null });
  });

  it("sanitizeReview lanza sin nota o sin resumen", () => {
    expect(() => sanitizeReview({ grade: "Z", summary: "x" }, s)).toThrow();
    expect(() => sanitizeReview({ grade: "A", summary: "" }, s)).toThrow();
    expect(() => sanitizeReview(null, s)).toThrow();
  });

  it("un hijo no ve la suma de porciones de la familia", () => {
    const kid = summarizePlan({
      dates: ["2026-12-14"], today: "2026-12-14", slots, mealsPerDay: 3,
      members: reviewMembers([ADULT, KID], { userId: "k1", isParent: false }),
      meals: [meal("2026-12-14", "lunch", [it_(CHICKEN, 100)], { servings: 1 })],
      locale: "es", viewer: { isParent: false },
    });
    expect(kid.members).toHaveLength(1);
    expect(kid.days[0].meals[0].needed).toBeNull();
  });
});

describe("utilidades", () => {
  it("thinkFilter quita el razonamiento <think> en streaming", () => {
    const f = thinkFilter();
    expect(f.push("<thi")).toBe("");
    expect(f.push("nk>pensando")).toBe("");
    expect(f.push("…</think>\n\nHola")).toBe("Hola");
    expect(f.push(" mundo")).toBe(" mundo");
    const g = thinkFilter();
    expect(g.push("Sin razonamiento")).toBe("Sin razonamiento");
  });

  it("takeToken limita por ventana", () => {
    const store = new Map<string, number[]>();
    expect(takeToken(store, "u", 2, 1000, 0)).toBe(true);
    expect(takeToken(store, "u", 2, 1000, 10)).toBe(true);
    expect(takeToken(store, "u", 2, 1000, 20)).toBe(false);
    expect(takeToken(store, "u", 2, 1000, 1500)).toBe(true);
  });
});
