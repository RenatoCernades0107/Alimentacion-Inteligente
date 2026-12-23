/**
 * Rasgos de un plato que importan para combinar comidas (de dónde sale su proteína, cuánta verdura trae, si
 * es fritura), calculados de sus ingredientes. Los usan el Chef IA y la revisión del plan. Puro.
 */
import { ingredientMacros, toGrams, type NutritionItem } from "./nutrition";

type TraitFood = { key?: string | null; category: string };
export type TraitItem = Omit<NutritionItem, "food"> & { food: NutritionItem["food"] & TraitFood };

/** Fuente principal de proteína del plato. */
export type ProteinBase = "red_meat" | "poultry" | "fish" | "egg" | "legume" | "dairy";

export type DishTraits = {
  /** null = ninguna fuente aporta proteína suficiente. */
  base: ProteinBase | null;
  /** Gramos de verdura (sin papa, camote, yuca ni choclo) y fruta por porción. */
  vegFruitG: number;
  fried: boolean;
};

export const FRIED_FOODS = new Set(["french_fries", "breaded_chicken", "chips", "frozen_snacks"]);
const FRIED_NAME = /\b(frit[oa]s?|fried|apanad[oa]s?|breaded|chicharr[oó]n(es)?|crispy|tempura|broaster|fries)\b/i;
/** Verduras que en realidad son almidón (cuentan como "papa/arroz", no como verdura). */
const STARCHY = new Set(["potato", "yellow_potato", "sweet_potato", "yuca", "olluco", "corn"]);
/** Frutas que se usan como condimento (jugo de limón), son casi pura grasa o son almidón (plátano de freír). */
const NOT_FRUIT = new Set(["lime", "lemon", "coconut", "plantain"]);
const POULTRY = new Set(["chicken", "chicken_breast", "chicken_thighs", "chicken_wings", "breaded_chicken", "turkey", "duck", "guinea_pig", "rabbit"]);
/** Pescados en conserva: están en "despensa", no en "pescados". */
export const CANNED_SEAFOOD = new Set(["tuna_can", "canned_fish"]);

export const isVeg = (f: TraitFood) => f.category === "produce" && !STARCHY.has(f.key ?? "");
export const isFruit = (f: TraitFood) => (f.category === "fruit" && !NOT_FRUIT.has(f.key ?? "")) || f.key === "fruit_pulp";
export const isFriedName = (name: string) => FRIED_NAME.test(name);
/** Carne, aves, pescados o mariscos (también en conserva). */
export const isAnimalFlesh = (f: TraitFood) => f.category === "meat" || f.category === "seafood" || CANNED_SEAFOOD.has(f.key ?? "");

function baseOf(f: TraitFood): ProteinBase | null {
  const key = f.key ?? "";
  if (f.category === "seafood" || CANNED_SEAFOOD.has(key)) return "fish";
  if (f.category === "meat") return POULTRY.has(key) ? "poultry" : "red_meat";
  if (key === "eggs") return "egg";
  if (f.category === "legumes") return "legume";
  // La mantequilla y la crema son lácteos pero casi no aportan proteína: no llegan al mínimo.
  if (f.category === "dairy" || key === "evaporated_milk") return "dairy";
  return null;
}

/** Proteína mínima por porción (g) para contar como la fuente del plato. */
const MIN_BASE_PROTEIN = 5;

/** Rasgos de una porción, solo con los ingredientes obligatorios. */
export function dishTraits(items: TraitItem[], servings: number, names: string[]): DishTraits {
  const n = Math.max(1, servings);
  const protein = new Map<ProteinBase, number>();
  let vegFruit = 0;
  let fried = names.some(isFriedName);
  for (const i of items) {
    if (i.optional) continue;
    if (FRIED_FOODS.has(i.food.key ?? "")) fried = true;
    const base = baseOf(i.food);
    if (base) protein.set(base, (protein.get(base) ?? 0) + (ingredientMacros(i)?.protein ?? 0) / n);
    if ((isVeg(i.food) || isFruit(i.food)) && i.quantity != null && i.unit != null) vegFruit += (toGrams(i.food, i.quantity, i.unit) ?? 0) / n;
  }
  const top = [...protein.entries()].sort((a, b) => b[1] - a[1])[0];
  return { base: top && top[1] >= MIN_BASE_PROTEIN ? top[0] : null, vegFruitG: Math.round(vegFruit), fried };
}
