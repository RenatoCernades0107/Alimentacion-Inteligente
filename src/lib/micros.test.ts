import { describe, expect, it } from "vitest";
import { coverage, ingredientMicros, macroTargets, MICRO_KEYS, microsPerServing, microTargets, parseMicros, type MicroItem } from "./micros";

const food = (micros_100g: MicroItem["food"]["micros_100g"], extra: Partial<MicroItem["food"]> = {}): MicroItem["food"] => ({
  kcal_100g: 100,
  g_per_unit: null,
  g_per_ml: null,
  micros_100g,
  ...extra,
});

describe("parseMicros", () => {
  it("se queda solo con claves conocidas y números finitos ≥ 0", () => {
    expect(parseMicros({ calcium: 120, iron: -1, vit_c: "5", zinc: Number.NaN, foo: 3, folate: 0 })).toEqual({ calcium: 120, folate: 0 });
  });

  it("null para valores que no son objeto o sin claves válidas", () => {
    expect(parseMicros(null)).toBeNull();
    expect(parseMicros("x")).toBeNull();
    expect(parseMicros({ foo: 1 })).toBeNull();
  });
});

describe("ingredientMicros", () => {
  it("escala por gramos", () => {
    const item: MicroItem = { quantity: 200, unit: "g", optional: false, food: food({ calcium: 100, vit_c: 10 }) };
    expect(ingredientMicros(item)).toEqual({ calcium: 200, vit_c: 20 });
  });

  it("usa la densidad para ml y el peso por unidad para unidades", () => {
    expect(ingredientMicros({ quantity: 1, unit: "l", optional: false, food: food({ calcium: 113 }, { g_per_ml: 1.03 }) })!.calcium).toBeCloseTo(1163.9);
    expect(ingredientMicros({ quantity: 2, unit: "unit", optional: false, food: food({ iron: 1 }, { g_per_unit: 50 }) })).toEqual({ iron: 1 });
  });

  it("{} sin cantidad; null sin dato o sin forma de pasar a gramos", () => {
    expect(ingredientMicros({ quantity: null, unit: null, optional: false, food: food(null) })).toEqual({});
    expect(ingredientMicros({ quantity: 1, unit: "g", optional: false, food: food(null) })).toBeNull();
    expect(ingredientMicros({ quantity: 1, unit: "unit", optional: false, food: food({ iron: 1 }) })).toBeNull();
  });
});

describe("microsPerServing", () => {
  it("suma los obligatorios, divide por porciones y redondea", () => {
    const items: MicroItem[] = [
      { quantity: 1, unit: "kg", optional: false, food: food({ calcium: 113, vit_d: 1.3 }) },
      { quantity: 100, unit: "g", optional: false, food: food({ calcium: 50, iron: 2.7 }) },
      { quantity: 500, unit: "g", optional: true, food: food({ calcium: 1000 }) },
    ];
    // calcio (1130 + 50) / 4 = 295; vit D 13 / 4 = 3.25 → 3.3; hierro 2.7 / 4 = 0.675 → 0.7
    expect(microsPerServing(items, 4)).toEqual({ micros: { calcium: 295, vit_d: 3.3, iron: 0.7 }, missing: 0 });
  });

  it("cuenta los ingredientes obligatorios sin dato y no divide por 0", () => {
    const items: MicroItem[] = [
      { quantity: 100, unit: "g", optional: false, food: food({ sodium: 400 }) },
      { quantity: 100, unit: "g", optional: false, food: food(null) },
      { quantity: 100, unit: "g", optional: true, food: food(null) },
    ];
    expect(microsPerServing(items, 0)).toEqual({ micros: { sodium: 400 }, missing: 1 });
  });
});

describe("microTargets", () => {
  it("null para menores de 1 año", () => {
    expect(microTargets({ years: 0, sex: null })).toBeNull();
    expect(microTargets({ years: 0.5, sex: "female" })).toBeNull();
  });

  it("tiene meta para las 12 claves", () => {
    expect(Object.keys(microTargets({ years: 30, sex: "male" })!).sort()).toEqual([...MICRO_KEYS].sort());
  });

  it("usa el tramo de edad y el sexo", () => {
    expect(microTargets({ years: 1, sex: null })!.calcium).toBe(700);
    expect(microTargets({ years: 3, sex: null })!.iron).toBe(7);
    expect(microTargets({ years: 4, sex: null })!.iron).toBe(10);
    expect(microTargets({ years: 30, sex: "female" })!.iron).toBe(18);
    expect(microTargets({ years: 30, sex: "male" })!.iron).toBe(8);
    expect(microTargets({ years: 55, sex: "female" })!.calcium).toBe(1200);
    expect(microTargets({ years: 55, sex: "male" })!.calcium).toBe(1000);
    expect(microTargets({ years: 75, sex: "male" })!.vit_d).toBe(20);
    expect(microTargets({ years: 16, sex: "male" })!.vit_c).toBe(75);
  });

  it("sin sexo usa la meta más alta, y para el tope de sodio la más baja", () => {
    const t = microTargets({ years: 30, sex: null })!;
    expect(t.iron).toBe(18);
    expect(t.vit_a).toBe(900);
    expect(t.fiber).toBe(38);
    expect(t.sodium).toBe(2300);
  });
});

describe("macroTargets", () => {
  const kcalOf = (m: { protein: number; carbs: number; fat: number }) => 4 * m.protein + 4 * m.carbs + 9 * m.fat;

  it("las kcal de los macros suman ≈ las kcal pedidas", () => {
    for (const [kcal, years, goal] of [[2000, 30, undefined], [1800, 40, "lose"], [1400, 10, undefined], [1000, 2, undefined], [2600, 17, "gain"]] as const) {
      expect(Math.abs(kcalOf(macroTargets(kcal, { years, goal })) - kcal), `${kcal} ${years}`).toBeLessThanOrEqual(10);
    }
  });

  it("reparte según la edad y la meta", () => {
    expect(macroTargets(2000, { years: 30 })).toEqual({ protein: 100, carbs: 250, fat: 67 });
    expect(macroTargets(2000, { years: 30, goal: "lose" }).protein).toBe(125);
    expect(macroTargets(2000, { years: 10 }).protein).toBe(75);
    expect(macroTargets(1000, { years: 2 })).toEqual({ protein: 30, carbs: 133, fat: 39 });
  });
});

describe("coverage", () => {
  it("fracción de la meta; null sin cantidad o sin meta", () => {
    expect(coverage(50, 200)).toBe(0.25);
    expect(coverage(undefined, 200)).toBeNull();
    expect(coverage(5, 0)).toBeNull();
    expect(coverage(5, undefined)).toBeNull();
  });
});
