import { describe, expect, it } from "vitest";
import { MealAiReply, ageBandLabel, buildMealAiMessages, normalizeMealAiReply, type MealAiContext } from "./meal-ai";
import { dishRows, type EditorFood } from "./meal-editor";

const food = (id: string, over: Partial<EditorFood> = {}): EditorFood => ({
  id, name_es: id, name_en: id, emoji: "", image_url: null, default_unit: "g", category: "meat",
  kcal_100g: 100, g_per_unit: null, g_per_ml: 1, protein_100g: 10, carbs_100g: 5, fat_100g: 2, micros_100g: null, ...over,
});

const rows = dishRows(
  [
    { food_id: "beef", quantity: 520, unit: "g", optional: false, food: food("beef") },
    { food_id: "potato", quantity: 480, unit: "g", optional: false, food: food("potato") },
    { food_id: "soy", quantity: 30, unit: "ml", optional: false, food: food("soy") },
  ],
  1,
);

const ctx: MealAiContext = {
  locale: "es",
  mealName: "Lomo saltado",
  slot: "lunch",
  servings: 4,
  share: 0.4,
  rows,
  candidates: [food("spinach", { category: "produce" }), food("egg", { default_unit: "unit", g_per_unit: 50 }), food("beef")],
  members: [
    {
      self: true, ageBand: "adulto 19–50", sex: "female", goal: "lose", portion: 1,
      targets: { key: "p:x", mealKcal: 650, mealMacros: { protein: 40, carbs: 72, fat: 22 }, dailyMicros: null },
    },
  ],
};

describe("respuesta de la IA", () => {
  it("valida con tolerancia y descarta lo que no sirve", () => {
    const parsed = MealAiReply.parse({
      summary: "  Sube la carne   y añade espinaca. ",
      adjustments: [
        { item: "i1", quantity: "613", reason: "+proteína" },
        { item: "i1", quantity: 700, reason: "duplicado" },
        { item: "i9", quantity: 10, reason: "no existe" },
        { item: "i2", quantity: 480, reason: "sin cambio" },
        { item: "i2", quantity: -3, reason: "negativo" },
      ],
      removals: [{ item: "i3", reason: "−sodio" }],
      additions: [
        { candidate: "c1", quantity: 9000, unit: "g", reason: "+hierro y fibra" },
        { candidate: "c2", quantity: 4, unit: "unit", reason: "+proteína" },
        { candidate: "c3", quantity: 100, unit: "g", reason: "ya está" },
        { candidate: "c99", quantity: 100, unit: "g", reason: "inventado" },
      ],
    });
    const s = normalizeMealAiReply(parsed, ctx);
    expect(s.summary).toBe("Sube la carne y añade espinaca.");
    expect(s.adjustments).toEqual([{ food_id: "beef", quantity: 615, unit: "g", reason: "+proteína" }]);
    expect(s.removals).toEqual([{ food_id: "soy", reason: "−sodio" }]);
    // Acotado a lo razonable para 4 porciones (120 g c/u).
    expect(s.additions.map((a) => [a.food.id, a.quantity, a.unit])).toEqual([
      ["spinach", 480, "g"],
      ["egg", 4, "unit"],
    ]);
  });

  it("una respuesta rota queda vacía en vez de fallar", () => {
    const parsed = MealAiReply.parse({ summary: 3, adjustments: "x" });
    expect(normalizeMealAiReply(parsed, ctx)).toEqual({ summary: "", adjustments: [], removals: [], additions: [] });
  });

  it("no deja quitar todo el plato", () => {
    const parsed = MealAiReply.parse({ summary: "", adjustments: [], additions: [], removals: [{ item: "i1", reason: "" }, { item: "i2", reason: "" }, { item: "i3", reason: "" }] });
    expect(normalizeMealAiReply(parsed, ctx).removals).toHaveLength(2);
  });

  it("descarta añadidos en unidades sin peso por unidad", () => {
    const parsed = MealAiReply.parse({ summary: "", adjustments: [], removals: [], additions: [{ candidate: "c1", quantity: 2, unit: "unit", reason: "" }] });
    expect(normalizeMealAiReply(parsed, ctx).additions).toEqual([]);
  });
});

describe("prompt", () => {
  it("lleva claves de ingredientes y candidatos, y nunca nombres ni pesos de la familia", () => {
    const { system, user } = buildMealAiMessages(ctx);
    expect(system).toMatch(/TODO el plato/);
    expect(user).toContain("i1: beef — 520 g");
    expect(user).toContain("c1: spinach");
    expect(user).toContain("Persona 1 (quien pregunta): adulto 19–50, mujer, meta: bajar de peso");
    expect(user).not.toMatch(/kg/);
  });

  it("rangos de edad", () => {
    expect(ageBandLabel(2)).toBe("1–3 años");
    expect(ageBandLabel(40)).toBe("adulto 19–50");
    expect(ageBandLabel(null)).toBe("edad desconocida");
  });
});
