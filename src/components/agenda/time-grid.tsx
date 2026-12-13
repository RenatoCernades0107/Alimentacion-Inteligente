"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Check, ChevronRight, Repeat } from "lucide-react";
import {
  clampLines, initialScrollMinutes, layoutDay, minutesToY, yToMinutes, type PlacedEvent,
} from "@/lib/agenda-layout";
import { parseDate } from "@/lib/dates";
import { fromMinutes, mealTime, SLOT_MINUTES, toMinutes } from "@/lib/meal-times";
import { mealName, type Meal, type MealSlot } from "@/lib/types";
import { cn } from "@/lib/utils";
import { KcalBar, KcalText, progressFor } from "./day-kcal";
import { PROPOSED_BLOCK, SLOT_STYLE } from "./slot-style";
import { useTimeFormat } from "./time-format";

/** Píxeles por hora de la rejilla (24 h = 1344 px). */
const HOUR_PX = 56;
const MIN_EVENT_PX = 22;
/** Mantener presionado este tiempo (ms) antes de poder arrastrar una comida. */
const LONG_PRESS_MS = 400;
/** Si el dedo se mueve más que esto antes del long-press, es un scroll y no un arrastre. */
const MOVE_TOLERANCE = 8;

type Drag = {
  meal: Meal;
  pointerId: number;
  el: HTMLElement;
  startX: number;
  startY: number;
  originDay: number;
  originMin: number;
  duration: number;
  /** Distancia (px) entre el borde superior del evento y donde se tomó. */
  grabPx: number;
  active: boolean;
  day: number;
  min: number;
};

export function TimeGrid({
  view, days, today, meals, slotTimes, canMove, myKcal, mealsPerDay, nowMinutes,
  onOpenMeal, onMoveMeal, onChangeTime, onEmptyTap, onOpenDay, onSwipe,
}: {
  view: "day" | "3days" | "week";
  days: string[];
  today: string;
  meals: Meal[];
  slotTimes: Record<MealSlot, string>;
  /** Puede mover comidas (padres). */
  canMove: boolean;
  myKcal: number | null;
  mealsPerDay: number;
  /** Minutos del día ahora mismo en la zona de la familia; null hasta montar en el cliente. */
  nowMinutes: number | null;
  onOpenMeal: (meal: Meal) => void;
  onMoveMeal: (meal: Meal, date: string, time: string) => void;
  /** Mantener presionada una comida sin arrastrarla: cambiar la hora a mano. */
  onChangeTime: (meal: Meal) => void;
  onEmptyTap: (date: string, minutes: number) => void;
  onOpenDay: (date: string) => void;
  onSwipe: (dir: 1 | -1) => void;
}) {
  const t = useTranslations("agenda");
  const ts = useTranslations("slots");
  const locale = useLocale();
  const { formatTime, hourLabel } = useTimeFormat();
  const scrollRef = useRef<HTMLDivElement>(null);
  const colsRef = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Tras soltar una comida arrastrada se ignora el click (y el swipe) que llega justo después. */
  const suppressUntil = useRef(0);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const [ghost, setGhost] = useState<{ id: string; day: number; min: number } | null>(null);

  const week = view === "week";
  const dayFmt = new Intl.DateTimeFormat(locale, { weekday: week ? "narrow" : "short", timeZone: "UTC" });
  const longFmt = new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

  // Comidas de cada día con su hora y su lugar en la columna.
  const columns = useMemo(
    () =>
      days.map((d) => {
        const dayMeals = meals.filter((m) => m.date === d);
        const byId = new Map(dayMeals.map((m) => [m.id, m]));
        const placed = layoutDay(
          dayMeals.map((m) => {
            const start = toMinutes(mealTime(m, slotTimes));
            return { id: m.id, start, end: start + SLOT_MINUTES[m.slot] };
          }),
        );
        return { date: d, meals: dayMeals, placed: placed.map((p) => ({ ...p, meal: byId.get(p.id)! })) };
      }),
    [days, meals, slotTimes],
  );

  // Al abrir (o cambiar de periodo) se baja hasta la hora actual o la primera comida.
  const firstDay = days[0];
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const visible = meals.filter((m) => days.includes(m.date)).map((m) => toMinutes(mealTime(m, slotTimes)));
    const min = initialScrollMinutes({
      nowMinutes: days.includes(today) ? nowMinutes : null,
      firstMealMinutes: visible.length ? Math.min(...visible) : null,
    });
    el.scrollTop = minutesToY(min, HOUR_PX);
    // Solo al cambiar de vista o de periodo (y cuando se conoce la hora): no al mover una comida.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, firstDay, nowMinutes === null]);

  // Mientras se arrastra una comida, el dedo no debe desplazar la rejilla (listener no pasivo).
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const block = (e: TouchEvent) => {
      if (drag.current?.active) e.preventDefault();
    };
    el.addEventListener("touchmove", block, { passive: false });
    return () => el.removeEventListener("touchmove", block);
  }, []);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  function clearDrag() {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    drag.current = null;
    setGhost(null);
  }

  function onPointerDown(e: React.PointerEvent<HTMLButtonElement>, meal: Meal, dayIdx: number, start: number) {
    if (!canMove || meal.status === "cancelled" || (e.pointerType === "mouse" && e.button !== 0)) return;
    const rect = e.currentTarget.getBoundingClientRect();
    drag.current = {
      meal, pointerId: e.pointerId, el: e.currentTarget, startX: e.clientX, startY: e.clientY,
      originDay: dayIdx, originMin: start, duration: SLOT_MINUTES[meal.slot], grabPx: e.clientY - rect.top,
      active: false, day: dayIdx, min: start,
    };
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const d = drag.current;
      if (!d) return;
      d.active = true;
      try {
        d.el.setPointerCapture(d.pointerId);
      } catch {
        // El puntero ya no existe: se ignora.
      }
      navigator.vibrate?.(12);
      setGhost({ id: d.meal.id, day: d.day, min: d.min });
    }, LONG_PRESS_MS);
  }

  function onPointerMove(e: React.PointerEvent) {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointerId) return;
    if (!d.active) {
      if (Math.hypot(e.clientX - d.startX, e.clientY - d.startY) > MOVE_TOLERANCE) clearDrag();
      return;
    }
    const cols = colsRef.current?.getBoundingClientRect();
    const scroller = scrollRef.current;
    if (!cols || !scroller) return;
    const day = Math.max(0, Math.min(days.length - 1, Math.floor(((e.clientX - cols.left) / cols.width) * days.length)));
    const min = yToMinutes(e.clientY - cols.top - d.grabPx, HOUR_PX, d.duration);
    // Desplaza la rejilla al acercarse a los bordes.
    const box = scroller.getBoundingClientRect();
    if (e.clientY < box.top + 56) scroller.scrollTop -= 12;
    else if (e.clientY > box.bottom - 40) scroller.scrollTop += 12;
    if (day !== d.day || min !== d.min) {
      d.day = day;
      d.min = min;
      setGhost({ id: d.meal.id, day, min });
    }
  }

  function onPointerUp(e: React.PointerEvent) {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointerId) return;
    if (d.active) {
      suppressUntil.current = Date.now() + 400;
      if (d.day !== d.originDay || d.min !== d.originMin) onMoveMeal(d.meal, days[d.day], fromMinutes(d.min));
      else onChangeTime(d.meal);
    }
    clearDrag();
  }

  const gridCols = { gridTemplateColumns: `2.5rem repeat(${days.length}, minmax(0, 1fr))` };
  const height = 24 * HOUR_PX;

  return (
    <div
      ref={scrollRef}
      className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain [scrollbar-width:thin]"
      onTouchStart={(e) => (touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY })}
      onTouchEnd={(e) => {
        const start = touch.current;
        touch.current = null;
        if (!start || Date.now() < suppressUntil.current || drag.current?.active) return;
        const dx = e.changedTouches[0].clientX - start.x;
        const dy = e.changedTouches[0].clientY - start.y;
        if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 2) onSwipe(dx < 0 ? 1 : -1);
      }}
    >
      {/* Encabezados de los días (fijos al desplazar) */}
      <div className="sticky top-0 z-20 grid border-b bg-background pb-1.5" style={gridCols}>
        <span />
        {columns.map(({ date, meals: dayMeals }) => {
          const isToday = date === today;
          const progress = progressFor(dayMeals, myKcal, mealsPerDay);
          const empty = dayMeals.length === 0 && date >= today;
          const dd = parseDate(date);
          if (view === "day") {
            return (
              <div key={date} className="flex min-w-0 items-center gap-2.5 px-2 pt-0.5">
                <span
                  aria-current={isToday ? "date" : undefined}
                  className={cn(
                    "flex size-9 shrink-0 items-center justify-center rounded-full text-lg font-bold tabular-nums",
                    isToday ? "bg-primary text-primary-foreground" : "bg-muted",
                  )}
                >
                  {dd.getUTCDate()}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className={cn("truncate text-sm font-semibold first-letter:uppercase", isToday && "text-primary")}>{longFmt.format(dd)}</span>
                    {progress && <KcalText progress={progress} className="shrink-0 text-xs font-medium" />}
                  </span>
                  {progress && <KcalBar progress={progress} className="mt-1" />}
                </span>
              </div>
            );
          }
          return (
            <div key={date} className="flex min-w-0 flex-col items-center gap-0.5 px-0.5">
              <button
                type="button"
                onClick={() => onOpenDay(date)}
                aria-label={longFmt.format(dd)}
                aria-current={isToday ? "date" : undefined}
                className="flex flex-col items-center rounded-xl px-1 pt-0.5 transition-colors active:bg-muted"
              >
                <span className={cn("text-[10px] font-semibold uppercase", isToday ? "text-primary" : "text-muted-foreground")}>
                  {dayFmt.format(dd).replace(".", "")}
                </span>
                <span
                  className={cn(
                    "flex size-8 items-center justify-center rounded-full text-base font-bold tabular-nums",
                    isToday && "bg-primary text-primary-foreground",
                  )}
                >
                  {dd.getUTCDate()}
                </span>
              </button>
              {empty ? (
                <Link
                  href={`/chef?date=${date}`}
                  aria-label={t("chefDay")}
                  className={cn(
                    "mt-0.5 inline-flex max-w-full items-center justify-center gap-1 truncate rounded-full bg-gradient-to-r from-violet-600 via-fuchsia-600 to-orange-500 text-[10px] font-semibold text-white",
                    week ? "size-5" : "px-2 py-0.5",
                  )}
                >
                  ✨{!week && <span className="truncate">{t("chefShort")}</span>}
                </Link>
              ) : progress ? (
                <KcalBar progress={progress} className="mt-1 w-[70%]" />
              ) : null}
            </div>
          );
        })}
      </div>

      {/* Rejilla de 24 h */}
      <div className="relative grid" style={{ ...gridCols, height }}>
        <div className="relative" aria-hidden>
          {Array.from({ length: 23 }, (_, i) => i + 1).map((h) => (
            <span key={h} className="absolute right-1.5 -translate-y-1/2 text-[10px] text-muted-foreground tabular-nums" style={{ top: h * HOUR_PX }}>
              {hourLabel(h)}
            </span>
          ))}
        </div>

        <div
          ref={colsRef}
          className="relative col-span-full col-start-2 grid"
          style={{
            gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))`,
            backgroundImage: `repeating-linear-gradient(to bottom, var(--color-border) 0, var(--color-border) 1px, transparent 1px, transparent ${HOUR_PX}px)`,
          }}
        >
          {columns.map(({ date, placed }, dayIdx) => (
            <div
              key={date}
              className={cn("relative border-l", date === today && "bg-primary/[0.04]")}
              onClick={(e) => {
                if (e.target !== e.currentTarget) return;
                const y = e.clientY - e.currentTarget.getBoundingClientRect().top;
                onEmptyTap(date, Math.floor((y / HOUR_PX) * 4) * 15);
              }}
            >
              {placed.map((p) => (
                <EventBlock
                  key={p.id}
                  placed={p}
                  meal={p.meal}
                  week={week}
                  day={view === "day"}
                  dragging={ghost?.id === p.id}
                  label={t("mealLabel", { name: mealName(p.meal, locale), slot: ts(p.meal.slot), time: formatTime(fromMinutes(p.start)) })}
                  status={p.meal.status === "proposed" ? t("proposedLabel") : p.meal.status === "completed" ? t("completedLabel") : null}
                  time={formatTime(fromMinutes(p.start))}
                  name={mealName(p.meal, locale)}
                  slotLabel={ts(p.meal.slot)}
                  onClick={() => {
                    if (Date.now() < suppressUntil.current) return;
                    onOpenMeal(p.meal);
                  }}
                  onPointerDown={(e) => onPointerDown(e, p.meal, dayIdx, p.start)}
                  onPointerMove={onPointerMove}
                  onPointerUp={onPointerUp}
                  onPointerCancel={clearDrag}
                />
              ))}

              {/* Ahora */}
              {date === today && nowMinutes !== null && (
                <div aria-hidden className="pointer-events-none absolute inset-x-0 z-10 h-0.5 bg-red-500" style={{ top: minutesToY(nowMinutes, HOUR_PX) }}>
                  <span className="absolute -top-1 -left-1 size-2.5 rounded-full bg-red-500" />
                </div>
              )}

              {/* Comida arrastrándose: aparece donde quedaría al soltarla */}
              {ghost && ghost.day === dayIdx && (() => {
                const src = columns.flatMap((c) => c.placed).find((x) => x.id === ghost.id);
                if (!src) return null;
                const style = SLOT_STYLE[src.meal.slot];
                return (
                  <div
                    aria-hidden
                    className={cn("pointer-events-none absolute inset-x-0.5 z-30 rounded-md border-l-[3px] px-1 py-0.5 shadow-lg ring-2 ring-primary", style.block)}
                    style={{ top: minutesToY(ghost.min, HOUR_PX), height: Math.max(MIN_EVENT_PX, minutesToY(SLOT_MINUTES[src.meal.slot], HOUR_PX) - 2) }}
                  >
                    <span className="block truncate text-[11px] font-bold">{formatTime(fromMinutes(ghost.min))}</span>
                    {!week && <span className="block truncate text-[11px] font-semibold">{mealName(src.meal, locale)}</span>}
                  </div>
                );
              })()}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function EventBlock({
  placed, meal, week, day, dragging, label, status, time, name, slotLabel, onClick, onPointerDown, onPointerMove, onPointerUp, onPointerCancel,
}: {
  placed: PlacedEvent;
  meal: Meal;
  week: boolean;
  day: boolean;
  dragging: boolean;
  label: string;
  status: string | null;
  time: string;
  name: string;
  slotLabel: string;
  onClick: () => void;
  onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => void;
  onPointerMove: (e: React.PointerEvent) => void;
  onPointerUp: (e: React.PointerEvent) => void;
  onPointerCancel: () => void;
}) {
  const top = minutesToY(placed.start, HOUR_PX) + 1;
  const height = Math.max(MIN_EVENT_PX, minutesToY(placed.end - placed.start, HOUR_PX) - 2);
  const proposed = meal.status === "proposed";
  const done = meal.status === "completed";
  // Texto más chico en Semana; la hora solo si hay alto suficiente.
  const lineHeight = week ? 12 : day ? 18 : 14;
  const showTime = height >= (week ? 40 : 36);
  const lines = clampLines(height - 4, lineHeight, showTime ? lineHeight : 0);

  return (
    <button
      type="button"
      aria-label={status ? `${label} (${status})` : label}
      onClick={onClick}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onContextMenu={(e) => e.preventDefault()}
      className={cn(
        "absolute z-[1] flex flex-col overflow-hidden rounded-md px-1 py-0.5 text-left shadow-sm transition-[opacity,transform] select-none [-webkit-touch-callout:none] focus-visible:z-20 focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98]",
        proposed ? PROPOSED_BLOCK : cn("border-l-[3px]", SLOT_STYLE[meal.slot].block),
        done && "opacity-60",
        dragging && "opacity-30",
      )}
      style={{
        top,
        height,
        left: `calc(${(placed.col / placed.cols) * 100}% + 1px)`,
        width: `calc(${100 / placed.cols}% - 2px)`,
      }}
    >
      {week ? (
        // En Semana las columnas son angostas: una palabra por línea, cortada con "…" si no cabe, y "…" al
        // final si quedan palabras sin mostrar. Nunca se parte una palabra en dos líneas.
        <span className="flex min-w-0 flex-col text-[10px] leading-[12px] font-semibold">
          {weekLines(name, lines).map((w, i) => (
            <span key={i} className="truncate">
              {i === 0 && done && <Check aria-hidden className="mr-0.5 inline size-3 -translate-y-px" strokeWidth={3} />}
              {w}
            </span>
          ))}
        </span>
      ) : (
        <span
          className={cn("font-semibold hyphens-auto [overflow-wrap:anywhere]", day ? "text-sm leading-[18px]" : "text-xs leading-[14px]")}
          // Se corta con "…" al final de la última línea que cabe (nunca a la mitad de una letra).
          style={{ display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: lines, overflow: "hidden" }}
        >
          {done && <Check aria-hidden className="mr-0.5 inline size-3 -translate-y-px" strokeWidth={3} />}
          {name}
        </span>
      )}
      {showTime && (
        <span className={cn("flex min-w-0 items-center gap-1 truncate opacity-80", week ? "text-[9px] leading-[12px]" : "text-[11px] leading-[14px]")}>
          <span className="truncate">
            {time}
            {day && ` · ${slotLabel}`}
            {proposed && !week && ` · ${status}`}
          </span>
          {day && meal.series_id && <Repeat aria-hidden className="size-3 shrink-0" />}
        </span>
      )}
      {day && height >= 56 && !proposed && <ChevronRight aria-hidden className="absolute top-1/2 right-1 size-4 -translate-y-1/2 opacity-40" />}
    </button>
  );
}

/** Palabras del nombre, una por línea, hasta `max` líneas; si sobran, la última termina en "…". */
function weekLines(name: string, max: number): string[] {
  // Las palabras cortas ("de", "con", "a") van en la misma línea que la siguiente.
  const words: string[] = [];
  for (const w of name.split(/\s+/).filter(Boolean)) {
    const prev = words.at(-1);
    if (prev && prev.length <= 3 && !prev.includes(" ")) words[words.length - 1] = `${prev} ${w}`;
    else words.push(w);
  }
  if (words.length <= max) return words;
  const shown = words.slice(0, Math.max(1, max));
  shown[shown.length - 1] += "…";
  return shown;
}
