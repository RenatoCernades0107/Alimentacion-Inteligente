import type { Country, Recipe } from "./types";

/**
 * Países del catálogo que se ofrecen en la app. Las recetas de EE. UU. siguen en la base (hay comidas
 * del calendario que las usan y su página se puede abrir), pero no se listan, no se sugieren y el Chef no
 * las propone. Para reactivarlas basta con agregar "US" aquí.
 */
export const ACTIVE_COUNTRIES: readonly Country[] = ["PE"];

/** ¿Se ofrece esta receta? Las propias de la familia siempre, sean del país que sean. */
export function isActiveRecipe(r: Pick<Recipe, "country"> & { family_id?: string | null }): boolean {
  return !!r.family_id || ACTIVE_COUNTRIES.includes(r.country);
}
