import { describe, expect, it } from "vitest";
import {
  addFood, applySuggestion, clampQuantity, clampSuggested, dishRows, dishServings, dishTotals, isDirty, microTone,
  scaleTotals, setRemoved, stepQuantity, toItemInputs, viewerPortion, viewerTargets, type EditorFood, type MealSuggestion,
} from "./meal-editor";

const food = (id: string, over: Partial<EditorFood> = {}): EditorFood => ({
  id, name_es: id, name_en: id, emoji: "", image_url: null, default_unit: "g", category: "meat",
  kcal_100g: 100, g_per_unit: null, g_per_ml: 1, protein_100g: 10, carbs_100g: 5, fat_100g: 2, micros_100g: { iron: 2 }, ...over,
});

const beef = food("beef", { kcal_100g: 200, protein_100g: 26, carbs_100g: 0, fat_100g: 10, micros_100g: { iron: 2.5, zinc: 5 } });
const potato = food("potato", { kcal_100g: 80, protein_100g: 2, carbs_100g: 18, fat_100g: 0, micros_100g: null });
const egg = food("egg", { default_unit: "unit", g_per_unit: 50, kcal_100g: 140, protein_100g: 12, carbs_100g: 1, fat_100g: 10, micros_100g: { vit_b12: 1 } });

const stored = [
  { food_id: "beef", quantity: 400, unit: "g" as const, optional: false, food: beef },
  { food_id: "potato", quantity: 500, unit: "g" as const, optional: false, food: potato },
  { food_id: "egg", quantity: null, unit: null, optional: true, food: egg },
];

describe("metas de quien mira", () => {
  it("reparte kcal y macros por la parte del día de la comida; micros diarios por edad y sexo", () => {
    const v = viewerTargets({ key: "p:a", kcal: 2000, years: 35, sex: "female", goal: "lose" }, 0.4);
    expect(v.mealKcal).toBe(800);
    // Bajando de peso: P 25 %, G 30 % → 125 g / 67 g / 225 g al día.
    expect(v.mealMacros).toEqual({ protein: 50, carbs: 90, fat: 27 });
    expect(v.dailyMicros?.iron).toBe(18);
  });

  it("sin kcal no hay meta de comida, pero sí micros si se sabe la edad", () => {
    const v = viewerTargets({ key: "p:a", kcal: null, years: 10, sex: null, goal: "maintain" }, 0.3);
    expect(v.mealKcal).toBeNull();
    expect(v.mealMacros).toBeNull();
    expect(v.dailyMicros?.calcium).toBe(1300);
    expect(viewerTargets({ key: "p:a", kcal: 2000, years: null, sex: null, goal: "maintain" }, 0.3).dailyMicros).toBeNull();
  });
});

describe("tono de los micros", () => {
  it("compara con la parte del día que le toca a la comida", () => {
    expect(microTone("iron", 0.35, 0.4)).toBe("good");
    expect(microTone("iron", 0.2, 0.4)).toBe("ok");
    expect(microTone("iron", 0.1, 0.4)).toBe("low");
  });
  it("el sodio es un tope: solo alerta si se pasa", () => {
    expect(microTone("sodium", 0.05, 0.4)).toBe("ok");
    expect(microTone("sodium", 0.6, 0.4)).toBe("high");
  });
});

describe("filas del editor", () => {
  it("muestra el plato completo (× escala) y guarda dividiendo por la escala", () => {
    const rows = dishRows(stored, 1.5);
    expect(rows.map((r) => r.quantity)).toEqual([600, 750, null]);
    expect(rows[2].unit).toBe("unit");
    const back = toItemInputs(rows, 1.5);
    expect(back).toEqual([
      { food_id: "beef", quantity: 400, unit: "g", optional: false },
      { food_id: "potato", quantity: 500, unit: "g", optional: false },
      { food_id: "egg", quantity: null, unit: "unit", optional: true },
    ]);
  });

  it("los quitados no se guardan ni cuentan, y se pueden recuperar", () => {
    const rows = setRemoved(dishRows(stored, 1), "potato", true);
    expect(toItemInputs(rows, 1).map((r) => r.food_id)).toEqual(["beef", "egg"]);
    expect(dishTotals(rows).kcal).toBe(800);
    expect(isDirty(rows, dishRows(stored, 1))).toBe(true);
    expect(isDirty(setRemoved(rows, "potato", false), dishRows(stored, 1))).toBe(false);
  });
});

describe("totales", () => {
  it("suma kcal, macros y micros de los obligatorios; cuenta los que no tienen micros", () => {
    const t = dishTotals(dishRows(stored, 1));
    expect(t.kcal).toBe(800 + 400);
    expect(t.protein).toBeCloseTo(104 + 10);
    expect(t.micros.iron).toBeCloseTo(10);
    expect(t.micros.zinc).toBeCloseTo(20);
    expect(t.microsMissing).toBe(1);
    expect(t.kcalComplete).toBe(true);
    const per = scaleTotals(t, 1 / 4);
    expect(per.kcal).toBe(300);
    expect(per.micros.iron).toBeCloseTo(2.5);
  });

  it("marca incompleto si falta el dato o no se puede pasar a gramos", () => {
    const rows = dishRows([{ food_id: "egg", quantity: 2, unit: "unit", optional: false, food: { ...egg, g_per_unit: null } }], 1);
    const t = dishTotals(rows);
    expect(t.kcalComplete).toBe(false);
    expect(t.macrosComplete).toBe(false);
    expect(t.microsMissing).toBe(1);
  });

  it("porciones del plato y porción de quien mira", () => {
    expect(dishServings(4, 1.5)).toBe(6);
    expect(dishServings(null, 1, 2.5)).toBe(2.5);
    expect(dishServings(null, 1, 0)).toBe(1);
    expect(viewerPortion(800, 400)).toBe(2);
    expect(viewerPortion(500, 400)).toBe(1.25);
    expect(viewerPortion(null, 400)).toBeNull();
  });
});

describe("cantidades", () => {
  it("− / + con pasos según la unidad", () => {
    expect(stepQuantity(130, "g", 1)).toBe(140);
    expect(stepQuantity(130, "g", -1)).toBe(120);
    expect(stepQuantity(50, "g", -1)).toBe(45);
    expect(stepQuantity(5, "g", -1)).toBe(1);
    expect(stepQuantity(null, "g", 1)).toBe(5);
    expect(stepQuantity(1, "unit", 1)).toBe(1.25);
    expect(stepQuantity(2, "unit", -1)).toBe(1.75);
    expect(stepQuantity(3, "unit", 1)).toBe(4);
  });

  it("acota a rangos razonables", () => {
    expect(clampQuantity(0, "g")).toBe(1);
    expect(clampQuantity(99999, "g")).toBe(5000);
    expect(clampQuantity(Number.NaN, "unit")).toBe(0.25);
  });

  it("acota y redondea las sugerencias de la IA", () => {
    expect(clampSuggested(130, 153, "g")).toBe(155);
    // Más de 4 veces la actual no es un ajuste.
    expect(clampSuggested(100, 2000, "g")).toBe(400);
    expect(clampSuggested(100, 1, "g")).toBe(25);
    expect(clampSuggested(null, 9000, "g")).toBe(5000);
    expect(clampSuggested(2, 2.4, "unit")).toBe(2.5);
  });
});

describe("sugerencias", () => {
  const s: MealSuggestion = {
    summary: "",
    adjustments: [{ food_id: "beef", quantity: 500, unit: "g", reason: "+proteína" }],
    removals: [{ food_id: "potato", reason: "−carbos" }],
    additions: [{ food: food("spinach", { kcal_100g: 23 }), quantity: 120, unit: "g", reason: "+hierro" }],
  };

  it("aplica ajustes, quitados y añadidos", () => {
    const rows = applySuggestion(dishRows(stored, 1), s);
    expect(rows.find((r) => r.food_id === "beef")?.quantity).toBe(500);
    expect(rows.find((r) => r.food_id === "potato")?.removed).toBe(true);
    expect(rows.find((r) => r.food_id === "spinach")).toMatchObject({ quantity: 120, unit: "g", removed: false });
  });

  it("añadir un alimento ya quitado lo recupera en vez de duplicarlo", () => {
    const rows = addFood(setRemoved(dishRows(stored, 1), "beef", true), beef, 300, "g");
    expect(rows.filter((r) => r.food_id === "beef")).toHaveLength(1);
    expect(rows[0]).toMatchObject({ removed: false, quantity: 300 });
  });
});
