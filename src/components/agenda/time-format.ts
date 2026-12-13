"use client";

import { useLocale } from "next-intl";
import { toMinutes } from "@/lib/meal-times";

/** Formato de horas según el idioma: "13:00" en español, "1:00 PM" en inglés. */
export function useTimeFormat() {
  const locale = useLocale();
  const fmt = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit", timeZone: "UTC" });
  const hourFmt = new Intl.DateTimeFormat(locale, { hour: "numeric", timeZone: "UTC" });
  const at = (min: number) => new Date(Date.UTC(2000, 0, 1, Math.floor(min / 60), min % 60));
  return {
    /** "HH:MM" → hora legible. */
    formatTime: (hhmm: string) => fmt.format(at(toMinutes(hhmm))),
    /** Etiqueta de la hora en el margen de la rejilla: "13:00" / "1 PM". */
    hourLabel: (h: number) => (locale === "en" ? hourFmt.format(at(h * 60)) : `${h}:00`),
  };
}
