/**
 * Horas de las comidas en el calendario. Cada franja tiene una hora por defecto (configurable por
 * familia en families.slot_times) y cada comida puede tener la suya propia (meals.time).
 * Las horas se manejan como "HH:MM" (24 h). Sin imports en tiempo de ejecución.
 */
import type { MealSlot } from "./types";

export const DEFAULT_SLOT_TIMES: Record<MealSlot, string> = {
  breakfast: "08:00",
  morning_snack: "10:30",
  lunch: "13:00",
  afternoon_snack: "16:30",
  dinner: "19:30",
};

/** Duración (minutos) con la que se dibuja cada franja en el calendario. */
export const SLOT_MINUTES: Record<MealSlot, number> = {
  breakfast: 45,
  morning_snack: 30,
  lunch: 60,
  afternoon_snack: 30,
  dinner: 60,
};

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)(:[0-5]\d)?$/;

/** "HH:MM" válido (acepta "HH:MM:SS" de Postgres y lo recorta); null si no lo es. */
export function normalizeTime(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const m = HHMM.exec(v.trim());
  return m ? `${m[1]}:${m[2]}` : null;
}

/** Horas de las franjas de la familia, completando con las por defecto. */
export function slotTimes(stored: unknown): Record<MealSlot, string> {
  const out = { ...DEFAULT_SLOT_TIMES };
  if (stored && typeof stored === "object") {
    for (const slot of Object.keys(out) as MealSlot[]) {
      const t = normalizeTime((stored as Record<string, unknown>)[slot]);
      if (t) out[slot] = t;
    }
  }
  return out;
}

/** Hora efectiva de una comida: la suya o la de su franja. */
export function mealTime(meal: { slot: MealSlot; time?: string | null }, times: Record<MealSlot, string>): string {
  return normalizeTime(meal.time) ?? times[meal.slot];
}

export const toMinutes = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
};

export const fromMinutes = (min: number) => {
  const c = Math.max(0, Math.min(23 * 60 + 59, Math.round(min)));
  return `${String(Math.floor(c / 60)).padStart(2, "0")}:${String(c % 60).padStart(2, "0")}`;
};
