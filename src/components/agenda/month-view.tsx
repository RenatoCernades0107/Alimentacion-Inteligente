"use client";

import Link from "next/link";
import { useRef } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Check, ChevronRight, Plus, Repeat } from "lucide-react";
import { Button } from "@/components/ui/button";
import { RecipeImage } from "@/components/recipe-image";
import { KcalChip } from "@/components/meals/kcal-chip";
import { monthGrid } from "@/lib/agenda-layout";
import { parseDate } from "@/lib/dates";
import { mealTime, toMinutes } from "@/lib/meal-times";
import { slotSiblings } from "@/lib/meals";
import { mealName, type Meal, type MealSlot } from "@/lib/types";
import { cn } from "@/lib/utils";
import { KcalBar, KcalText, progressFor } from "./day-kcal";
import { PROPOSED_CHIP, SLOT_STYLE } from "./slot-style";
import { useTimeFormat } from "./time-format";

const MAX_CHIPS = 3;

/** Vista Mes: cada día con chips de color por comida; al tocar un día, su agenda aparece abajo. */
export function MonthView({
  date, today, meals, slotTimes, isParent, myKcal, mealsPerDay, onSelectDay, onOpenDay, onOpenMeal, onAdd, onSwipe,
}: {
  date: string;
  today: string;
  meals: Meal[];
  slotTimes: Record<MealSlot, string>;
  isParent: boolean;
  myKcal: number | null;
  mealsPerDay: number;
  onSelectDay: (date: string) => void;
  /** Abre el día en la vista Día. */
  onOpenDay: (date: string) => void;
  onOpenMeal: (meal: Meal) => void;
  onAdd: (date: string) => void;
  onSwipe: (dir: 1 | -1) => void;
}) {
  const t = useTranslations("agenda");
  const tc = useTranslations("calendar");
  const ts = useTranslations("slots");
  const locale = useLocale();
  const { formatTime } = useTimeFormat();
  const touch = useRef<{ x: number; y: number } | null>(null);

  const weeks = monthGrid(date);
  const month = date.slice(0, 7);
  const weekdayFmt = new Intl.DateTimeFormat(locale, { weekday: "narrow", timeZone: "UTC" });
  const longFmt = new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

  const sorted = (list: Meal[]) =>
    [...list].sort((a, b) => toMinutes(mealTime(a, slotTimes)) - toMinutes(mealTime(b, slotTimes)));
  const byDate = new Map<string, Meal[]>();
  for (const m of meals) byDate.set(m.date, [...(byDate.get(m.date) ?? []), m]);

  const selected = sorted(byDate.get(date) ?? []);
  const selectedProgress = progressFor(selected, myKcal, mealsPerDay);

  return (
    <div
      className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-24"
      onTouchStart={(e) => (touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY })}
      onTouchEnd={(e) => {
        const start = touch.current;
        touch.current = null;
        if (!start) return;
        const dx = e.changedTouches[0].clientX - start.x;
        const dy = e.changedTouches[0].clientY - start.y;
        if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 2) onSwipe(dx < 0 ? 1 : -1);
      }}
    >
      <div className="grid grid-cols-7" aria-hidden>
        {weeks[0].map((d) => (
          <span key={d} className="pt-1 pb-1.5 text-center text-[10px] font-semibold text-muted-foreground uppercase">
            {weekdayFmt.format(parseDate(d))}
          </span>
        ))}
      </div>

      <div className="grid grid-cols-7">
        {weeks.flat().map((d) => {
          const dayMeals = sorted(byDate.get(d) ?? []);
          const other = d.slice(0, 7) !== month;
          const isToday = d === today;
          const isSel = d === date;
          const progress = progressFor(dayMeals, myKcal, mealsPerDay);
          const extra = dayMeals.length - MAX_CHIPS;
          return (
            <button
              key={d}
              type="button"
              onClick={() => onSelectDay(d)}
              aria-label={`${longFmt.format(parseDate(d))}${dayMeals.length ? ` · ${dayMeals.length}` : ""}`}
              aria-pressed={isSel}
              className={cn(
                "flex h-[5.25rem] min-w-0 flex-col items-stretch gap-px overflow-hidden border-t px-0.5 pt-0.5 text-left transition-colors",
                isSel ? "bg-primary/10" : "active:bg-muted",
                other && "opacity-45",
              )}
            >
              <span
                className={cn(
                  "mx-auto flex size-[22px] shrink-0 items-center justify-center rounded-full text-xs font-semibold tabular-nums",
                  isToday ? "bg-primary text-primary-foreground" : isSel && "ring-2 ring-primary",
                )}
              >
                {parseDate(d).getUTCDate()}
              </span>
              {dayMeals.slice(0, MAX_CHIPS).map((m) => (
                <span
                  key={m.id}
                  className={cn(
                    "block truncate rounded-[4px] px-[3px] text-[9px] leading-[13px] font-semibold",
                    m.status === "proposed" ? PROPOSED_CHIP : SLOT_STYLE[m.slot].chip,
                    m.status === "completed" && "opacity-60",
                  )}
                >
                  {mealName(m, locale)}
                </span>
              ))}
              {extra > 0 && <span className="text-center text-[9px] leading-[11px] font-semibold text-muted-foreground">{t("more", { count: extra })}</span>}
              {progress && progress.total > 0 && <KcalBar progress={progress} className="mx-auto mt-auto mb-1 w-3/4 shrink-0" />}
            </button>
          );
        })}
      </div>

      {/* Agenda del día elegido */}
      <section className="mt-1 border-t pt-3" aria-live="polite">
        <div className="flex items-center justify-between gap-2">
          <h2 className="min-w-0 truncate text-sm font-bold first-letter:uppercase">
            {longFmt.format(parseDate(date))}
            {selectedProgress && selectedProgress.total > 0 && (
              <>
                {" · "}
                <KcalText progress={selectedProgress} />
              </>
            )}
          </h2>
          <Button variant="ghost" size="sm" className="shrink-0 rounded-full text-primary" onClick={() => onOpenDay(date)}>
            {t("openDay")} <ChevronRight />
          </Button>
        </div>

        {selected.length === 0 ? (
          <div className="mt-2 space-y-2">
            <p className="text-sm text-muted-foreground">{t("noMeals")}</p>
            {date >= today && (
              <Link
                href={`/chef?date=${date}`}
                className="flex items-center gap-3 rounded-2xl bg-gradient-to-br from-violet-600 via-fuchsia-600 to-orange-500 p-3 text-white shadow-lg shadow-fuchsia-600/20 transition-transform active:scale-[0.98]"
              >
                <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-white/20 text-lg">✨</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold">{tc("chefCtaTitle")}</span>
                  <span className="block text-xs text-white/85">{tc("chefCtaBody")}</span>
                </span>
                <ChevronRight className="size-5 shrink-0" />
              </Link>
            )}
            <Button variant="outline" className="w-full rounded-xl" onClick={() => onAdd(date)}>
              <Plus /> {isParent ? tc("addMeal") : tc("proposeMeal")}
            </Button>
          </div>
        ) : (
          <ul className="mt-1 divide-y">
            {selected.map((m) => {
              const time = formatTime(mealTime(m, slotTimes));
              return (
                <li key={m.id}>
                  <button type="button" onClick={() => onOpenMeal(m)} className="flex w-full items-center gap-3 py-2 text-left active:bg-muted/60">
                    <span className="relative shrink-0">
                      <RecipeImage
                        src={m.recipe?.image_url}
                        emoji={m.recipe?.emoji}
                        recipeId={m.recipe?.id}
                        className={cn("size-11 rounded-xl text-xl", m.status === "completed" && "opacity-50")}
                      />
                      <span className={cn("absolute -top-0.5 -left-0.5 size-2.5 rounded-full ring-2 ring-background", SLOT_STYLE[m.slot].dot)} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className={cn("block truncate text-sm font-semibold", m.status === "completed" && "text-muted-foreground line-through")}>
                        {mealName(m, locale)}
                      </span>
                      <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
                        <span>{ts(m.slot)} · {time}</span>
                        <KcalChip meal={m} siblings={slotSiblings(m, selected)} myKcal={myKcal} mealsPerDay={mealsPerDay} />
                        {m.status === "completed" && <Check className="size-3.5 text-primary" strokeWidth={3} aria-label={tc("completed")} />}
                        {m.status === "proposed" && <span className="rounded-full bg-amber-200 px-2 font-medium text-amber-900">{tc("proposed")}</span>}
                        {m.series_id && <Repeat className="size-3" aria-label={tc("repeats")} />}
                      </span>
                    </span>
                    <ChevronRight className="size-4 shrink-0 text-muted-foreground/60" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
