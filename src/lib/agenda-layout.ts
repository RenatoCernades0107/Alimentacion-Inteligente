/**
 * Lógica pura del calendario del inicio (vistas Día / 3 días / Semana / Mes): rangos de fechas de cada
 * vista, cómo se avanza de un periodo al otro, la cuadrícula del mes, la posición vertical de las comidas
 * en la rejilla horaria y el reparto del ancho entre comidas que se solapan. Sin React ni Supabase.
 */
import { addDays, formatISO, parseDate, startOfWeek } from "./dates";
import { toMinutes } from "./meal-times";
import type { MealSlot } from "./types";

export const AGENDA_VIEWS = ["day", "3days", "week", "month"] as const;
export type AgendaView = (typeof AGENDA_VIEWS)[number];

/** Vista por defecto (decisión de producto): 3 días. */
export const DEFAULT_VIEW: AgendaView = "3days";

/** Cookie donde se recuerda la última vista elegida. */
export const VIEW_COOKIE = "agenda_view";

export function parseView(v: unknown): AgendaView | null {
  return typeof v === "string" && (AGENDA_VIEWS as readonly string[]).includes(v) ? (v as AgendaView) : null;
}

/** Días que muestra la rejilla horaria en cada vista (el mes no es rejilla horaria). */
export const VIEW_DAYS: Record<Exclude<AgendaView, "month">, number> = { day: 1, "3days": 3, week: 7 };

/** Primer día del mes de la fecha. */
export function startOfMonth(date: string) {
  return `${date.slice(0, 8)}01`;
}

/** Último día del mes de la fecha. */
export function endOfMonth(date: string) {
  const d = parseDate(startOfMonth(date));
  d.setUTCMonth(d.getUTCMonth() + 1);
  d.setUTCDate(0);
  return formatISO(d);
}

/** Suma meses conservando el día cuando existe (31 ene + 1 mes = 28/29 feb). */
export function addMonths(date: string, n: number) {
  const [y, m, d] = date.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(d, last));
  return formatISO(first);
}

/** Semanas (lunes a domingo) que cubren el mes de la fecha; cada una con sus 7 días. */
export function monthGrid(date: string): string[][] {
  const start = startOfWeek(startOfMonth(date));
  const end = endOfMonth(date);
  const weeks: string[][] = [];
  for (let w = start; w <= end; w = addDays(w, 7)) weeks.push(Array.from({ length: 7 }, (_, i) => addDays(w, i)));
  return weeks;
}

/** Días visibles de la vista. En "3 días" empieza en la fecha elegida (como Google Calendar). */
export function viewDays(view: AgendaView, date: string): string[] {
  if (view === "month") return monthGrid(date).flat();
  const first = view === "week" ? startOfWeek(date) : date;
  return Array.from({ length: VIEW_DAYS[view] }, (_, i) => addDays(first, i));
}

/** Primer y último día que hay que cargar para la vista. */
export function viewRange(view: AgendaView, date: string): { start: string; end: string } {
  const days = viewDays(view, date);
  return { start: days[0], end: days[days.length - 1] };
}

/** Fecha del periodo anterior (-1) o siguiente (+1). */
export function shiftDate(view: AgendaView, date: string, dir: number) {
  if (view === "month") return addMonths(date, dir);
  return addDays(date, dir * VIEW_DAYS[view]);
}

// ───────────────────────────────────────── Rejilla horaria ─────────────────────────────────────────

/** Snap al arrastrar una comida (minutos). */
export const SNAP_MINUTES = 15;
const DAY_MINUTES = 24 * 60;

export const snapMinutes = (min: number, step = SNAP_MINUTES) => Math.round(min / step) * step;

/** Minutos → posición vertical (px) en una rejilla de 24 h con `hourPx` píxeles por hora. */
export const minutesToY = (min: number, hourPx: number) => (min / 60) * hourPx;

/**
 * Posición vertical (px) → minutos del día, ajustados al snap y dentro del día para un evento de
 * `duration` minutos (no puede empezar antes de 00:00 ni terminar después de 24:00).
 */
export function yToMinutes(y: number, hourPx: number, duration = 0, step = SNAP_MINUTES) {
  const raw = snapMinutes((y / hourPx) * 60, step);
  return Math.max(0, Math.min(DAY_MINUTES - Math.max(step, duration), raw));
}

/** Franja cuya hora por defecto está más cerca de los minutos dados (empate: la más temprana). */
export function nearestSlot(min: number, slots: MealSlot[], times: Record<MealSlot, string>): MealSlot {
  let best = slots[0];
  let bestDiff = Infinity;
  for (const s of slots) {
    const diff = Math.abs(toMinutes(times[s]) - min);
    if (diff < bestDiff) {
      best = s;
      bestDiff = diff;
    }
  }
  return best;
}

export type TimedEvent = { id: string; start: number; end: number };
export type PlacedEvent = { id: string; start: number; end: number; col: number; cols: number };

/**
 * Reparte el ancho de la columna de un día entre comidas que se solapan, como Google Calendar: los eventos
 * que se tocan (directa o indirectamente) forman un grupo; cada uno toma la primera columna libre y todo el
 * grupo se divide en tantas columnas como necesitó. Devuelve los eventos ordenados por inicio.
 */
export function layoutDay(events: TimedEvent[]): PlacedEvent[] {
  const sorted = [...events].sort((a, b) => a.start - b.start || b.end - a.end || a.id.localeCompare(b.id));
  const out: PlacedEvent[] = [];
  let group: PlacedEvent[] = [];
  let colEnds: number[] = [];
  let groupEnd = -Infinity;

  const flush = () => {
    for (const e of group) e.cols = colEnds.length;
    out.push(...group);
    group = [];
    colEnds = [];
  };

  for (const e of sorted) {
    const end = Math.max(e.end, e.start + 1);
    if (e.start >= groupEnd) flush();
    let col = colEnds.findIndex((colEnd) => colEnd <= e.start);
    if (col === -1) {
      col = colEnds.length;
      colEnds.push(end);
    } else {
      colEnds[col] = end;
    }
    group.push({ id: e.id, start: e.start, end, col, cols: 1 });
    groupEnd = Math.max(groupEnd, end);
  }
  flush();
  return out;
}

/**
 * Hasta dónde desplazar la rejilla al abrirla (minutos): un poco antes de la hora actual si hoy está a la
 * vista; si no, un poco antes de la primera comida; si no hay comidas, las 7:00.
 */
export function initialScrollMinutes(args: { nowMinutes: number | null; firstMealMinutes: number | null }) {
  if (args.nowMinutes !== null) return Math.max(0, args.nowMinutes - 90);
  if (args.firstMealMinutes !== null) return Math.max(0, args.firstMealMinutes - 45);
  return 7 * 60;
}

/** Líneas de texto que caben en un bloque de `height` px (para el line-clamp del nombre). */
export function clampLines(height: number, lineHeight: number, reserved = 0) {
  return Math.max(1, Math.floor((height - reserved) / lineHeight));
}
