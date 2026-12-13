import { describe, expect, it } from "vitest";
import {
  addMonths, clampLines, endOfMonth, initialScrollMinutes, layoutDay, minutesToY, monthGrid, nearestSlot, parseView,
  shiftDate, snapMinutes, viewDays, viewRange, yToMinutes,
} from "./agenda-layout";
import { DEFAULT_SLOT_TIMES } from "./meal-times";

describe("vistas y rangos", () => {
  it("parseView acepta solo vistas conocidas", () => {
    expect(parseView("week")).toBe("week");
    expect(parseView("3days")).toBe("3days");
    expect(parseView("year")).toBeNull();
    expect(parseView(undefined)).toBeNull();
  });

  it("día, 3 días y semana", () => {
    // 2026-12-13 es domingo.
    expect(viewDays("day", "2026-12-13")).toEqual(["2026-12-13"]);
    expect(viewDays("3days", "2026-12-13")).toEqual(["2026-12-13", "2026-12-14", "2026-12-15"]);
    expect(viewRange("week", "2026-12-13")).toEqual({ start: "2026-12-07", end: "2026-12-13" });
  });

  it("la cuadrícula del mes empieza en lunes y cubre el mes completo", () => {
    const weeks = monthGrid("2026-12-13");
    expect(weeks[0][0]).toBe("2026-11-30");
    expect(weeks.at(-1)!.at(-1)).toBe("2027-01-03");
    expect(weeks).toHaveLength(5);
    expect(weeks.every((w) => w.length === 7)).toBe(true);
    // Febrero 2027 empieza en lunes y tiene 28 días: 4 semanas exactas.
    expect(monthGrid("2027-02-10")).toHaveLength(4);
    expect(viewRange("month", "2026-12-01")).toEqual({ start: "2026-11-30", end: "2027-01-03" });
  });

  it("fin de mes y suma de meses", () => {
    expect(endOfMonth("2028-02-05")).toBe("2028-02-29");
    expect(addMonths("2027-01-31", 1)).toBe("2027-02-28");
    expect(addMonths("2026-12-13", 1)).toBe("2027-01-13");
    expect(addMonths("2026-01-13", -1)).toBe("2025-12-13");
  });

  it("avanza y retrocede según la vista", () => {
    expect(shiftDate("day", "2026-12-13", 1)).toBe("2026-12-14");
    expect(shiftDate("3days", "2026-12-13", -1)).toBe("2026-12-10");
    expect(shiftDate("week", "2026-12-13", 1)).toBe("2026-12-20");
    expect(shiftDate("month", "2026-12-31", 2)).toBe("2027-02-28");
  });
});

describe("rejilla horaria", () => {
  it("convierte minutos y píxeles con snap de 15 minutos", () => {
    expect(minutesToY(90, 48)).toBe(72);
    expect(snapMinutes(52)).toBe(45);
    expect(snapMinutes(53)).toBe(60);
    expect(yToMinutes(72, 48)).toBe(90);
    expect(yToMinutes(-30, 48)).toBe(0);
    // Un evento de 60 min no puede pasar de las 23:00.
    expect(yToMinutes(48 * 23.9, 48, 60)).toBe(23 * 60);
  });

  it("elige la franja más cercana", () => {
    const slots = ["breakfast", "lunch", "dinner"] as const;
    expect(nearestSlot(7 * 60, [...slots], DEFAULT_SLOT_TIMES)).toBe("breakfast");
    expect(nearestSlot(14 * 60 + 30, [...slots], DEFAULT_SLOT_TIMES)).toBe("lunch");
    expect(nearestSlot(17 * 60, [...slots], DEFAULT_SLOT_TIMES)).toBe("dinner");
  });

  it("los eventos que no se tocan usan todo el ancho", () => {
    const out = layoutDay([
      { id: "a", start: 480, end: 525 },
      { id: "b", start: 780, end: 840 },
    ]);
    expect(out.map((e) => [e.id, e.col, e.cols])).toEqual([["a", 0, 1], ["b", 0, 1]]);
  });

  it("los que se solapan se reparten el ancho", () => {
    const out = layoutDay([
      { id: "sopa", start: 780, end: 840 },
      { id: "segundo", start: 780, end: 840 },
      { id: "postre", start: 810, end: 840 },
      { id: "cena", start: 1170, end: 1230 },
    ]);
    const byId = Object.fromEntries(out.map((e) => [e.id, e]));
    expect(byId.sopa.cols).toBe(3);
    expect(new Set([byId.sopa.col, byId.segundo.col, byId.postre.col])).toEqual(new Set([0, 1, 2]));
    expect(byId.cena).toMatchObject({ col: 0, cols: 1 });
  });

  it("reutiliza columnas libres dentro del mismo grupo", () => {
    const out = layoutDay([
      { id: "a", start: 0, end: 60 },
      { id: "b", start: 30, end: 120 },
      { id: "c", start: 60, end: 90 },
    ]);
    const byId = Object.fromEntries(out.map((e) => [e.id, e]));
    expect(byId.c.col).toBe(0);
    expect(out.every((e) => e.cols === 2)).toBe(true);
  });

  it("desplazamiento inicial y líneas del nombre", () => {
    expect(initialScrollMinutes({ nowMinutes: 600, firstMealMinutes: 480 })).toBe(510);
    expect(initialScrollMinutes({ nowMinutes: null, firstMealMinutes: 480 })).toBe(435);
    expect(initialScrollMinutes({ nowMinutes: null, firstMealMinutes: null })).toBe(420);
    expect(clampLines(48, 12, 14)).toBe(2);
    expect(clampLines(10, 12)).toBe(1);
  });
});
