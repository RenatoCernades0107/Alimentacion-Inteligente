import { describe, expect, it } from "vitest";
import { recipes } from "../../supabase/data/recipes.mjs";
import { ACTIVE_COUNTRIES, isActiveRecipe } from "./recipe-catalog";
import { fitsSlot, type DishCard } from "./chef";
import { ALL_SLOTS } from "./meals";
import type { Country } from "./types";

const catalog = recipes as unknown as { slug: string; country: Country; meals: string[] }[];

describe("catálogo activo", () => {
  it("oculta las recetas de EE. UU. del catálogo, pero no las propias de la familia", () => {
    expect(isActiveRecipe({ country: "US", family_id: null })).toBe(false);
    expect(isActiveRecipe({ country: "PE", family_id: null })).toBe(true);
    expect(isActiveRecipe({ country: "US", family_id: "f1" })).toBe(true);
    expect(catalog.filter((r) => isActiveRecipe(r)).every((r) => ACTIVE_COUNTRIES.includes(r.country))).toBe(true);
  });

  it("alcanza para una semana sin repetir en cada franja", () => {
    const active = catalog.filter((r) => isActiveRecipe(r));
    for (const slot of ALL_SLOTS) {
      const n = active.filter((r) => fitsSlot({ meal_types: r.meals } as unknown as DishCard, slot)).length;
      expect(n, slot).toBeGreaterThanOrEqual(7);
    }
  });
});
