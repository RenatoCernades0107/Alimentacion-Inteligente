import { Apple, Coffee, Cookie, Moon, Soup, type LucideIcon } from "lucide-react";
import type { MealSlot } from "@/lib/types";

/**
 * Color de cada franja en el calendario (los mismos tonos que la línea de tiempo anterior):
 * desayuno ámbar, media mañana lima, almuerzo naranja, merienda rosa, cena índigo.
 * `block`: evento en la rejilla horaria (borde izquierdo de color) · `chip`: chip de la vista Mes · `dot`: punto.
 */
export const SLOT_STYLE: Record<MealSlot, { icon: LucideIcon; block: string; chip: string; dot: string }> = {
  breakfast: {
    icon: Coffee,
    block: "border-amber-500 bg-amber-100 text-amber-950 dark:bg-amber-400/20 dark:text-amber-50",
    chip: "bg-amber-100 text-amber-900 dark:bg-amber-400/25 dark:text-amber-50",
    dot: "bg-amber-500",
  },
  morning_snack: {
    icon: Apple,
    block: "border-lime-500 bg-lime-100 text-lime-950 dark:bg-lime-400/20 dark:text-lime-50",
    chip: "bg-lime-100 text-lime-900 dark:bg-lime-400/25 dark:text-lime-50",
    dot: "bg-lime-500",
  },
  lunch: {
    icon: Soup,
    block: "border-orange-500 bg-orange-100 text-orange-950 dark:bg-orange-400/20 dark:text-orange-50",
    chip: "bg-orange-100 text-orange-900 dark:bg-orange-400/25 dark:text-orange-50",
    dot: "bg-orange-500",
  },
  afternoon_snack: {
    icon: Cookie,
    block: "border-pink-500 bg-pink-100 text-pink-950 dark:bg-pink-400/20 dark:text-pink-50",
    chip: "bg-pink-100 text-pink-900 dark:bg-pink-400/25 dark:text-pink-50",
    dot: "bg-pink-500",
  },
  dinner: {
    icon: Moon,
    block: "border-indigo-500 bg-indigo-100 text-indigo-950 dark:bg-indigo-400/25 dark:text-indigo-50",
    chip: "bg-indigo-100 text-indigo-900 dark:bg-indigo-400/25 dark:text-indigo-50",
    dot: "bg-indigo-500",
  },
};

/** Una comida propuesta por un hijo (aún sin aceptar): borde punteado ámbar sobre fondo rayado. */
export const PROPOSED_BLOCK =
  "border-2 border-dashed border-amber-500 bg-amber-50 text-amber-950 bg-[repeating-linear-gradient(135deg,transparent_0_6px,rgb(245_158_11/0.14)_6px_12px)] dark:bg-amber-950/50 dark:text-amber-50";

/** Chip de una comida propuesta en la vista Mes. */
export const PROPOSED_CHIP = "border border-dashed border-amber-500 bg-amber-50 text-amber-900 dark:bg-amber-950/50 dark:text-amber-50";
