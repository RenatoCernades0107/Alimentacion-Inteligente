"use client";

import { useLocale, useTranslations } from "next-intl";
import { mealKcal } from "@/lib/meals";
import { dayProgress, type DayProgress } from "@/lib/portions";
import type { Meal } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Progreso de la meta de kcal del día de quien mira (la misma cuenta que DayGoal); null sin meta. */
export function progressFor(meals: Meal[], myKcal: number | null, mealsPerDay: number): DayProgress | null {
  if (!myKcal) return null;
  return dayProgress({
    targetKcal: myKcal,
    mealsPerDay,
    meals: meals.map((m) => ({ slot: m.slot, status: m.status, kcalPerServing: mealKcal(m)?.kcal ?? null })),
  });
}

/** Barrita bajo el encabezado de cada día: % de la meta diaria de kcal; ámbar si se pasa del 110 %. */
export function KcalBar({ progress, className }: { progress: DayProgress; className?: string }) {
  const t = useTranslations("agenda");
  const percent = Math.round(progress.ratio * 100);
  return (
    <span
      role="progressbar"
      aria-label={t("goalProgress", { percent })}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.min(100, percent)}
      className={cn("block h-1 overflow-hidden rounded-full bg-muted", className)}
    >
      <span
        className={cn("block h-full rounded-full transition-[width]", progress.status === "over" ? "bg-amber-500" : "bg-primary")}
        style={{ width: `${Math.min(100, percent)}%` }}
      />
    </span>
  );
}

/** "1.420 / 1.850 kcal" */
export function KcalText({ progress, className }: { progress: DayProgress; className?: string }) {
  const t = useTranslations("agenda");
  const nf = new Intl.NumberFormat(useLocale());
  return (
    <span className={cn("tabular-nums", progress.status === "over" ? "text-amber-700 dark:text-amber-400" : "text-primary", className)}>
      {t("kcalOf", { total: nf.format(progress.total), target: nf.format(progress.target) })}
    </span>
  );
}
