"use client";

import Link from "next/link";
import { useEffect, useOptimistic, useRef, useState, useSyncExternalStore, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { enUS, es } from "react-day-picker/locale";
import { toast } from "sonner";
import { ChevronDown, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { MealDrawer, type MealDraft, type RecipeOption } from "@/components/meals/meal-drawer";
import { MealActionsDrawer } from "@/components/meals/meal-actions";
import { ScopeDialog } from "@/components/meals/scope-dialog";
import { moveMeal, setMealTime, type Scope } from "@/app/actions/meals";
import {
  AGENDA_VIEWS, nearestSlot, shiftDate, VIEW_COOKIE, viewDays, type AgendaView as View,
} from "@/lib/agenda-layout";
import { fromLocal, parseDate, toLocal } from "@/lib/dates";
import { fromMinutes, mealTime, normalizeTime } from "@/lib/meal-times";
import { mealName, type Meal, type MealSlot } from "@/lib/types";
import { cn } from "@/lib/utils";
import { MonthView } from "./month-view";
import { TimeGrid } from "./time-grid";
import { useTimeFormat } from "./time-format";

/** Minutos del día ahora mismo en la zona horaria de la familia (se actualiza cada 30 s). */
function useNowMinutes(timeZone: string): number | null {
  return useSyncExternalStore(
    (notify) => {
      const id = setInterval(notify, 30_000);
      return () => clearInterval(id);
    },
    () => {
      const parts = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date());
      const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
      return get("hour") * 60 + get("minute");
    },
    () => null,
  );
}

type Move = { meal: Meal; date: string; time: string | null };
type OptimisticMove = Move & { scope: Scope };

/** Toque en un hueco vacío: la comida que se cree ahí toma esa hora (MealDrawer no maneja horas). */
type PendingTap = { date: string; slot: MealSlot; time: string; known: Set<string>; until: number };

/**
 * Inicio tipo Google Calendar: vistas Día / 3 días / Semana (rejilla horaria) y Mes. Se navega con
 * `?date=` y `?view=` (la última vista se recuerda en una cookie). Tocar una comida abre sus acciones;
 * mantenerla presionada y arrastrarla la mueve de hora o de día (padres).
 */
export function AgendaView({
  view, date, today, timeZone, meals, mealDates, recipes, slots, slotTimes, isParent, mealsPerDay, myKcal, leading, actions, banner,
}: {
  view: View;
  date: string;
  today: string;
  timeZone: string;
  meals: Meal[];
  mealDates: string[];
  recipes: RecipeOption[];
  slots: MealSlot[];
  slotTimes: Record<MealSlot, string>;
  isParent: boolean;
  mealsPerDay: number;
  /** Meta diaria de kcal de quien mira; null si faltan sus datos. */
  myKcal: number | null;
  /** Antes del título (avatar). */
  leading?: ReactNode;
  /** Después del título (avisos, descargar plan). */
  actions?: ReactNode;
  /** Aviso sobre la rejilla (activar notificaciones); se oculta si no muestra nada. */
  banner?: ReactNode;
}) {
  const t = useTranslations("agenda");
  const tc = useTranslations("common");
  const tcal = useTranslations("calendar");
  const locale = useLocale();
  const router = useRouter();
  const { formatTime } = useTimeFormat();
  const nowMinutes = useNowMinutes(timeZone);
  const [navigating, startNav] = useTransition();
  const [, startMove] = useTransition();
  const [draft, setDraft] = useState<MealDraft | null>(null);
  const [selected, setSelected] = useState<Meal | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [askScope, setAskScope] = useState<Move | null>(null);
  const [timeFor, setTimeFor] = useState<Meal | null>(null);
  const [timeValue, setTimeValue] = useState("");
  const pendingTap = useRef<PendingTap | null>(null);

  const [shown, applyMove] = useOptimistic(meals, (state: Meal[], mv: OptimisticMove) =>
    state.map((m) => {
      if (m.id === mv.meal.id) return { ...m, date: mv.date, time: mv.time };
      const sameSeries = mv.scope === "series" && mv.meal.series_id && m.series_id === mv.meal.series_id;
      return sameSeries && !m.is_exception && m.status === "planned" && m.date >= today ? { ...m, time: mv.time } : m;
    }),
  );

  const days = viewDays(view, date);
  const visible = view === "month" ? date.slice(0, 7) === today.slice(0, 7) : days.includes(today);
  const monthFmt = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" });

  function go(d: string, v: View = view) {
    if (v !== view) document.cookie = `${VIEW_COOKIE}=${v}; path=/; max-age=31536000; samesite=lax`;
    startNav(() => router.push(`/?date=${d}&view=${v}`, { scroll: false }));
  }

  // La comida creada tras tocar un hueco vacío toma la hora tocada (si no es la de su franja).
  useEffect(() => {
    const p = pendingTap.current;
    if (!p) return;
    if (Date.now() > p.until) {
      pendingTap.current = null;
      return;
    }
    const created = meals.find((m) => m.date === p.date && m.slot === p.slot && !p.known.has(m.id) && !normalizeTime(m.time));
    if (!created) return;
    pendingTap.current = null;
    setMealTime(created.id, p.time, created.series_id ? "series" : "one").catch(() => toast.error(tc("error")));
  }, [meals, tc]);

  function openDraft(d: string, slot: MealSlot, minutes?: number) {
    pendingTap.current = null;
    if (minutes !== undefined && isParent) {
      const time = fromMinutes(minutes);
      if (time !== slotTimes[slot]) {
        pendingTap.current = {
          date: d, slot, time, known: new Set(meals.filter((m) => m.date === d).map((m) => m.id)), until: Date.now() + 10 * 60_000,
        };
      }
    }
    setDraft({ date: d, slot });
  }

  function addFromFab() {
    const d = view === "month" ? date : days.includes(today) ? today : days[0];
    if (d === today && nowMinutes !== null) return openDraft(d, nearestSlot(nowMinutes, slots, slotTimes));
    const taken = new Set(shown.filter((m) => m.date === d).map((m) => m.slot));
    openDraft(d, slots.find((s) => !taken.has(s)) ?? slots[0]);
  }

  function commit(mv: Move, scope: Scope) {
    startMove(async () => {
      applyMove({ ...mv, scope });
      try {
        if (mv.date === mv.meal.date) await setMealTime(mv.meal.id, mv.time, scope);
        else await moveMeal(mv.meal.id, mv.date, mv.time, scope);
        toast.success(t("moved"));
        router.refresh();
      } catch {
        toast.error(tc("error"));
      }
    });
  }

  /** Cambiar el día aplica solo a esta comida; la hora de una comida que se repite puede aplicar a todas. */
  function requestMove(mv: Move) {
    if (mv.meal.series_id && mv.date === mv.meal.date) setAskScope(mv);
    else commit(mv, "one");
  }

  const dayMeals = shown.filter((m) => m.date === date);

  return (
    <>
      {/* Encabezado: avatar · mes (salto a cualquier fecha) · avisos · PDF · Hoy */}
      <header className="flex shrink-0 items-center gap-1.5 pt-3 pb-2">
        {leading}
        <h1 className="min-w-0 flex-1">
          <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
            <PopoverTrigger
              aria-label={t("pickDate")}
              className="inline-flex max-w-full items-center gap-1 rounded-xl px-1.5 py-1 text-lg font-extrabold tracking-tight active:bg-muted"
            >
              <span className="truncate first-letter:uppercase">{monthFmt.format(parseDate(date))}</span>
              <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
            </PopoverTrigger>
            <PopoverContent align="start" className="w-auto p-2">
              <Calendar
                mode="single"
                locale={locale === "en" ? enUS : es}
                weekStartsOn={1}
                selected={toLocal(date)}
                defaultMonth={toLocal(date)}
                onSelect={(d) => {
                  if (!d) return;
                  setPickerOpen(false);
                  go(fromLocal(d));
                }}
                modifiers={{ hasMeals: mealDates.map(toLocal) }}
                modifiersClassNames={{
                  hasMeals: "after:absolute after:bottom-1 after:left-1/2 after:size-1 after:-translate-x-1/2 after:rounded-full after:bg-primary",
                }}
                className="[--cell-size:--spacing(10)]"
              />
            </PopoverContent>
          </Popover>
        </h1>
        {actions}
        {!visible && (
          <Button variant="outline" size="sm" className="shrink-0 rounded-full" onClick={() => go(today)}>
            {tc("today")}
          </Button>
        )}
      </header>

      {/* Vistas: Día / 3 días / Semana / Mes, con flechas para el periodo anterior y el siguiente */}
      <div className="flex shrink-0 items-center gap-1 pb-2">
        <Button variant="ghost" size="icon-sm" className="shrink-0 rounded-full" onClick={() => go(shiftDate(view, date, -1))} aria-label={t("prevPeriod")}>
          <ChevronLeft />
        </Button>
        <div role="radiogroup" aria-label={t("viewLabel")} className="flex flex-1 rounded-xl bg-muted p-0.5">
          {AGENDA_VIEWS.map((v) => (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={v === view}
              onClick={() => go(date, v)}
              className={cn(
                "flex-1 rounded-[10px] py-1.5 text-xs font-semibold transition-colors",
                v === view ? "bg-background text-foreground shadow-sm" : "text-muted-foreground active:bg-background/60",
              )}
            >
              {t(`views.${v}`)}
            </button>
          ))}
        </div>
        <Button variant="ghost" size="icon-sm" className="shrink-0 rounded-full" onClick={() => go(shiftDate(view, date, 1))} aria-label={t("nextPeriod")}>
          <ChevronRight />
        </Button>
      </div>

      <div className="shrink-0 empty:hidden [&>*]:mt-0 [&>*]:mb-2">{banner}</div>

      {!isParent && <p className="shrink-0 pb-2 text-center text-xs text-muted-foreground">{tcal("childHint")}</p>}

      {/* Día vacío: invitación a armarlo con el Chef IA */}
      {view === "day" && dayMeals.length === 0 && date >= today && (
        <Link
          href={`/chef?date=${date}`}
          className="mb-2 flex shrink-0 items-center gap-3 rounded-2xl bg-gradient-to-br from-violet-600 via-fuchsia-600 to-orange-500 p-3 text-white shadow-lg shadow-fuchsia-600/20 transition-transform active:scale-[0.98]"
        >
          <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-white/20 text-lg">✨</span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold">{tcal("chefCtaTitle")}</span>
            <span className="block text-xs text-white/85">{tcal("chefCtaBody")}</span>
          </span>
          <ChevronRight className="size-5 shrink-0" />
        </Link>
      )}

      <div className={cn("-mx-4 flex min-h-0 flex-1 flex-col px-1 transition-opacity", navigating && "opacity-60")} aria-busy={navigating}>
        {view === "month" ? (
          <MonthView
            date={date}
            today={today}
            meals={shown}
            slotTimes={slotTimes}
            isParent={isParent}
            myKcal={myKcal}
            mealsPerDay={mealsPerDay}
            onSelectDay={(d) => go(d)}
            onOpenDay={(d) => go(d, "day")}
            onOpenMeal={setSelected}
            onAdd={(d) => {
              const taken = new Set(shown.filter((m) => m.date === d).map((m) => m.slot));
              openDraft(d, slots.find((s) => !taken.has(s)) ?? slots[0]);
            }}
            onSwipe={(dir) => go(shiftDate(view, date, dir))}
          />
        ) : (
          <TimeGrid
            view={view}
            days={days}
            today={today}
            meals={shown}
            slotTimes={slotTimes}
            canMove={isParent}
            myKcal={myKcal}
            mealsPerDay={mealsPerDay}
            nowMinutes={nowMinutes}
            onOpenMeal={setSelected}
            onMoveMeal={(meal, d, time) => requestMove({ meal, date: d, time })}
            onChangeTime={(meal) => {
              setTimeValue(mealTime(meal, slotTimes));
              setTimeFor(meal);
            }}
            onEmptyTap={(d, minutes) => openDraft(d, nearestSlot(minutes, slots, slotTimes), minutes)}
            onOpenDay={(d) => go(d, "day")}
            onSwipe={(dir) => go(shiftDate(view, date, dir))}
          />
        )}
      </div>

      {/* Agregar comida */}
      <button
        type="button"
        onClick={addFromFab}
        aria-label={isParent ? tcal("addMeal") : tcal("proposeMeal")}
        className="fixed right-[max(1rem,calc(50vw-16rem+1rem))] bottom-[calc(5.75rem+env(safe-area-inset-bottom))] z-30 flex size-14 items-center justify-center rounded-2xl bg-background text-primary shadow-lg ring-1 shadow-black/20 ring-border transition-transform active:scale-95"
      >
        <Plus className="size-7" strokeWidth={2.5} />
      </button>

      <MealDrawer
        draft={draft}
        onClose={() => {
          setDraft(null);
          // Se espera un poco a que llegue la comida creada (ver PendingTap).
          if (pendingTap.current) pendingTap.current.until = Math.min(pendingTap.current.until, Date.now() + 15_000);
        }}
        recipes={recipes}
        slots={slots}
        isParent={isParent}
      />
      <MealActionsDrawer
        meal={selected}
        today={today}
        isParent={isParent}
        onClose={() => setSelected(null)}
        onEdit={(m) => {
          setSelected(null);
          setDraft({ id: m.id, seriesId: m.series_id, date: m.date, slot: m.slot, recipeId: m.recipe_id, title: m.title, recurrence: m.series?.recurrence ?? null, kcalPerServing: m.kcal_per_serving });
        }}
      />

      <ScopeDialog
        open={!!askScope}
        action="edit"
        onChoose={(scope) => {
          if (askScope) commit(askScope, scope);
          setAskScope(null);
        }}
        onCancel={() => setAskScope(null)}
      />

      {/* Cambiar la hora sin arrastrar (mantener presionada una comida y soltarla sin moverla) */}
      <Drawer open={!!timeFor} onOpenChange={(o) => !o && setTimeFor(null)}>
        <DrawerContent>
          {timeFor && (
            <form
              className="mx-auto w-full max-w-lg space-y-3 px-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))]"
              onSubmit={(e) => {
                e.preventDefault();
                const time = normalizeTime(timeValue);
                if (!time) return;
                const meal = timeFor;
                setTimeFor(null);
                if (time !== mealTime(meal, slotTimes)) requestMove({ meal, date: meal.date, time });
              }}
            >
              <DrawerHeader className="px-0 text-left">
                <DrawerTitle>{t("changeTime")}</DrawerTitle>
                <DrawerDescription>{mealName(timeFor, locale)}</DrawerDescription>
              </DrawerHeader>
              <label className="flex flex-col gap-1 text-sm font-medium">
                {t("time")}
                <Input type="time" step={900} required value={timeValue} onChange={(e) => setTimeValue(e.target.value)} className="h-11" autoFocus />
              </label>
              <p className="text-xs text-muted-foreground">{t("changeTimeHint")}</p>
              <Button type="submit" className="h-11 w-full">{tc("save")}</Button>
              {normalizeTime(timeFor.time) && (
                <Button
                  type="button"
                  variant="ghost"
                  className="w-full"
                  onClick={() => {
                    const meal = timeFor;
                    setTimeFor(null);
                    requestMove({ meal, date: meal.date, time: null });
                  }}
                >
                  {t("slotDefault", { time: formatTime(slotTimes[timeFor.slot]) })}
                </Button>
              )}
            </form>
          )}
        </DrawerContent>
      </Drawer>
    </>
  );
}
