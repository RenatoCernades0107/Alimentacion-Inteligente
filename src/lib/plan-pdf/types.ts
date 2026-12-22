import type { Country, MealSlot, MealStatus, Unit } from "@/lib/types";
import type { ShoppingEntry } from "./shopping";

export type PlanItem = { name: string; quantity: number | null; unit: Unit | null; optional: boolean };

export type PlanRecipe = {
  description: string | null;
  country: Country;
  minutes: number | null;
  servings: number;
  steps: string[];
  sourceUrl: string | null;
  /** JPEG ya recortado y reducido; null si la receta no tiene foto. */
  photo: Buffer | null;
  photoCredit: { author: string; license: string } | null;
};

export type PlanMeal = {
  id: string;
  date: string;
  slot: MealSlot;
  status: MealStatus;
  name: string;
  /** null si es una comida escrita a mano, sin receta. */
  recipe: PlanRecipe | null;
  items: PlanItem[];
};

export type PlanShopping = {
  entries: ShoppingEntry[];
  /** Comidas planificadas (desde hoy) con las que se calculó. */
  mealCount: number;
  /** De esas, cuántas no tienen ingredientes registrados. */
  mealsWithoutItems: number;
  /** Propuestas de los hijos que aún no se aceptan y por eso no cuentan. */
  proposals: number;
  /** Comidas planificadas de días que ya pasaron: no se cocinarán, así que no cuentan. */
  past: number;
  /** Precios de la cadena elegida (null si se pidió sin tienda). */
  prices?: PlanPrices | null;
};

/** Producto elegido para un alimento, con lo que hay que llevar y su precio de hoy. */
export type PlanPriceRow = {
  product: string;
  /** "2 × S/ 4.50" o "0.75 kg × S/ 5.79" */
  detail: string | null;
  total: number | null;
  /** Promedio guardado y entre cadenas, ya con formato ("Prom. S/ 4.70 · Entre tiendas S/ 4.80"). */
  averages: string | null;
};

export type PlanPrices = {
  storeName: string;
  /** Día de los precios, ya con formato ("22 dic"). */
  day: string;
  total: number;
  /** Alimentos por comprar sin producto elegido. */
  unchosen: number;
  rows: Record<string, PlanPriceRow | null>;
};

export type PlanData = {
  locale: "es" | "en";
  familyName: string;
  today: string;
  /** Días elegidos (YYYY-MM-DD), ordenados. */
  dates: string[];
  /** Franjas del día de la familia, en orden. */
  slots: MealSlot[];
  /** Comidas de esos días, ordenadas por fecha y franja. */
  meals: PlanMeal[];
  /** Detalle de cada comida (foto, ingredientes, preparación). */
  showPlan: boolean;
  /** Lista de compras; null si no se pidió. */
  shopping: PlanShopping | null;
};
