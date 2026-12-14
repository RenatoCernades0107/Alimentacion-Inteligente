import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { foods } from "../supabase/data/foods.mjs";
import { MICRO_ORDER, micros } from "../supabase/data/micros.mjs";
import { macros, nutrition } from "../supabase/data/nutrition.mjs";
import { recipes } from "../supabase/data/recipes.mjs";
import { MICRO_KEYS, microsPerServing, parseMicros, type MicroItem, type MicroKey } from "../src/lib/micros";

// Las tablas .mjs no tienen tipos: se declaran aquí.
type FoodTuple = [key: string, es: string, en: string, category: string, emoji: string, img: string | null, days: number, unit: "unit" | "g" | "kg" | "ml" | "l", aliases: string[]];
type Recipe = { slug: string; servings: number; ing: [string, number, boolean?][] };
const foodList = foods as unknown as FoodTuple[];
const recipeList = recipes as unknown as Recipe[];
const table = micros as unknown as Record<string, Record<MicroKey, number>>;
const kcalTable = nutrition as unknown as Record<string, [number, (number | null)?, (number | null)?]>;
const macroTable = macros as unknown as Record<string, [number, number, number]>;
const categoryOf = new Map(foodList.map((f) => [f[0], f[3]]));
const unitOf = new Map(foodList.map((f) => [f[0], f[7]]));

/** Tope plausible por 100 g de cada micro, con los alimentos que lo pasan con razón. */
const MAX: Record<MicroKey, [number, string[]]> = {
  fiber: [55, []], // salvado 43 g, canela y curry 53 g
  calcium: [2000, ["baking_powder"]], // el polvo de hornear es fosfato/carbonato de calcio
  iron: [70, ["thyme"]], // tomillo seco 124 mg (dato USDA)
  magnesium: [650, []],
  potassium: [2500, []],
  sodium: [40000, []], // sal: 38 758 mg
  zinc: [12, []],
  vit_a: [1600, ["offal", "paprika"]], // hígado de pollo ~3300 µg RAE; páprika ~2500
  vit_c: [200, []],
  vit_d: [20, []], // trucha ~16 µg
  vit_b12: [25, []], // pulpo 20 µg, hígado 17 µg
  folate: [800, ["yeast"]], // levadura seca ~2300 µg DFE
};

/** Alimentos de origen vegetal que sí traen B12: fortificados o con trazas medidas por USDA. */
const PLANT_B12 = new Set(["cereal", "plant_milk", "mushrooms"]);
const PLANT_CATEGORIES = new Set(["fruit", "produce", "legumes", "nuts", "spices"]);

describe("micros del catálogo", () => {
  it("el orden de la tabla son las claves de MicroKey", () => {
    expect([...MICRO_ORDER].sort()).toEqual([...MICRO_KEYS].sort());
  });

  it("cada alimento tiene sus micros y no sobra ninguno", () => {
    const keys = new Set(foodList.map((f) => f[0]));
    expect(foodList.filter((f) => !table[f[0]]).map((f) => f[0])).toEqual([]);
    expect(Object.keys(table).filter((k) => !keys.has(k))).toEqual([]);
  });

  it("tienen las 12 claves con números ≥ 0 y parseMicros las conserva todas", () => {
    for (const [key, m] of Object.entries(table)) {
      expect(Object.keys(m).sort(), key).toEqual([...MICRO_KEYS].sort());
      for (const k of MICRO_KEYS) {
        expect(Number.isFinite(m[k]), `${key}.${k}`).toBe(true);
        expect(m[k], `${key}.${k}`).toBeGreaterThanOrEqual(0);
      }
      expect(Object.keys(parseMicros(m) ?? {}), key).toHaveLength(12);
    }
  });

  it("no pasan los topes plausibles (salvo excepciones conocidas)", () => {
    for (const [key, m] of Object.entries(table)) {
      for (const k of MICRO_KEYS) {
        const [max, exceptions] = MAX[k];
        if (!exceptions.includes(key)) expect(m[k], `${key}.${k}`).toBeLessThanOrEqual(max);
      }
    }
    // Las excepciones siguen siendo excepciones (si no, sobran en la lista).
    for (const k of MICRO_KEYS) for (const key of MAX[k][1]) expect(table[key][k], `${key}.${k}`).toBeGreaterThan(MAX[k][0]);
  });

  it("la fibra cabe en 100 g junto con los macros", () => {
    // Fibra (g/100 g) + proteína + carbohidratos disponibles + grasa no pueden pasar de 100 g.
    for (const [key, m] of Object.entries(table)) {
      const [p, c, f] = macroTable[key];
      expect(m.fiber + p + c + f, key).toBeLessThanOrEqual(101);
    }
  });

  it("los vegetales no tienen B12 (salvo fortificados) ni vitamina D", () => {
    for (const [key, m] of Object.entries(table)) {
      if (!PLANT_CATEGORIES.has(categoryOf.get(key)!) && !["plant_milk", "cereal", "tofu", "hummus", "peanut_butter"].includes(key)) continue;
      if (!PLANT_B12.has(key)) expect(m.vit_b12, key).toBe(0);
    }
    for (const key of ["spinach", "orange", "lentils", "potato", "rice", "quinoa", "almonds"]) expect(table[key].vit_d, key).toBe(0);
  });

  it("las carnes, pescados y mariscos tienen B12 y nada de fibra", () => {
    for (const [key, m] of Object.entries(table)) {
      if (categoryOf.get(key) !== "meat" && categoryOf.get(key) !== "seafood") continue;
      expect(m.vit_b12, key).toBeGreaterThan(0.1);
      if (key !== "breaded_chicken" && key !== "ham") expect(m.fiber, key).toBe(0);
    }
  });

  it("valores conocidos caen en su rango", () => {
    const m = table;
    // Lácteos: leche ~113 mg de calcio, quesos mucho más.
    expect(m.milk.calcium).toBeGreaterThanOrEqual(110);
    expect(m.milk.calcium).toBeLessThanOrEqual(125);
    expect(m.parmesan.calcium).toBeGreaterThan(1000);
    // Espinaca: folato y vitamina A altos.
    expect(m.spinach.folate).toBeGreaterThan(150);
    expect(m.spinach.vit_a).toBeGreaterThan(300);
    expect(m.spinach.iron).toBeGreaterThan(2);
    // Hígado: vitamina A, B12 y hierro muy altos.
    expect(m.offal.vit_a).toBeGreaterThan(3000);
    expect(m.offal.vit_b12).toBeGreaterThan(10);
    expect(m.offal.iron).toBeGreaterThan(8);
    // Carne de res: B12, hierro y zinc.
    for (const key of ["beef_steak", "ground_beef", "beef_stew"]) {
      expect(m[key].vit_b12, key).toBeGreaterThan(1);
      expect(m[key].zinc, key).toBeGreaterThan(3);
    }
    // Pescados grasos: vitamina D.
    expect(m.salmon.vit_d).toBeGreaterThan(5);
    expect(m.trout.vit_d).toBeGreaterThan(5);
    // Cítricos y ajíes: vitamina C. Zanahoria y camote: vitamina A.
    expect(m.orange.vit_c).toBeGreaterThan(40);
    expect(m.bell_pepper.vit_c).toBeGreaterThan(100);
    expect(m.carrot.vit_a).toBeGreaterThan(600);
    expect(m.sweet_potato.vit_a).toBeGreaterThan(600);
    // Sodio: sal (38 758 mg), sillao y embutidos altos; fruta casi nada.
    expect(m.salt.sodium).toBeGreaterThan(38000);
    expect(m.soy_sauce.sodium).toBeGreaterThan(5000);
    expect(m.ham.sodium).toBeGreaterThan(800);
    expect(m.banana.sodium).toBeLessThan(5);
    // Potasio: plátano ~360 mg, papa ~420 mg.
    expect(m.banana.potassium).toBeGreaterThan(300);
    expect(m.potato.potassium).toBeGreaterThan(350);
    // Menestras: fibra y folato. Harina, arroz y pasta enriquecidos: ácido fólico.
    expect(m.lentils.fiber).toBeGreaterThan(8);
    expect(m.lentils.folate).toBeGreaterThan(300);
    expect(m.rice.folate).toBeGreaterThan(200);
    // Aceites y azúcar: casi nada.
    for (const key of ["vegetable_oil", "olive_oil", "sugar"]) {
      expect(m[key].vit_c + m[key].vit_b12 + m[key].folate + m[key].fiber, key).toBe(0);
      expect(m[key].sodium, key).toBeLessThan(5);
    }
    // Leche vegetal fortificada: calcio, D y B12 parecidos a la leche.
    expect(m.plant_milk.calcium).toBeGreaterThan(100);
    expect(m.plant_milk.vit_b12).toBeGreaterThan(0.3);
  });
});

describe("micros de las recetas", () => {
  const items = (r: Recipe): MicroItem[] =>
    r.ing.map(([key, quantity, optional]) => ({
      quantity,
      unit: unitOf.get(key) ?? null,
      optional: !!optional,
      food: { kcal_100g: kcalTable[key][0], g_per_unit: kcalTable[key][1] ?? null, g_per_ml: kcalTable[key][2] ?? null, micros_100g: table[key] },
    }));

  it("están completos y son realistas por porción", () => {
    for (const r of recipeList) {
      const { micros: m, missing } = microsPerServing(items(r), r.servings);
      expect(missing, r.slug).toBe(0);
      expect(Object.keys(m).sort(), r.slug).toEqual([...MICRO_KEYS].sort());
      expect(m.sodium!, r.slug).toBeLessThan(4000);
      expect(m.potassium!, r.slug).toBeLessThan(4000);
      expect(m.vit_a!, r.slug).toBeLessThan(3000);
    }
  });
});

describe("seed.sql", () => {
  it("está al día con los micros (regenerar con node scripts/build-seed.mjs)", () => {
    const seed = readFileSync(new URL("../supabase/seed.sql", import.meta.url), "utf8");
    for (const [key] of foodList) {
      const start = seed.indexOf(`  ('${key}', `);
      expect(start, `${key} no está en el seed`).toBeGreaterThan(-1);
      const line = seed.slice(start, seed.indexOf("\n", start));
      expect(line.includes(`'${JSON.stringify(table[key])}'::jsonb)`), `${key}: micros desactualizados en el seed`).toBe(true);
    }
  });
});
