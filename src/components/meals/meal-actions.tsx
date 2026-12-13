"use client";

import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import { BookOpen, Check, ChevronDown, ChevronRight, Clock, Pencil, Repeat, Trash2, X } from "lucide-react";
import { Drawer, DrawerContent, DrawerTitle } from "@/components/ui/drawer";
import { Button, buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { FoodImage } from "@/components/food-image";
import { ScopeDialog } from "@/components/meals/scope-dialog";
import { StockHint, useMealItems, type Loaded } from "@/components/meals/meal-items";
import { MealIngredientEditor } from "@/components/meals/meal-ingredient-editor";
import { MicroChips, TargetBar } from "@/components/meals/meal-nutrition";
import { PortionTable } from "@/components/meals/portion-table";
import { RecipeImage } from "@/components/recipe-image";
import { completeMeal, deleteMeal, reviewProposal, setPortionScale, type Scope } from "@/app/actions/meals";
import { DEFAULT_SLOT_TIMES, mealTime } from "@/lib/meal-times";
import { roundQuantity } from "@/lib/meal-editor";
import { MICRO_KEYS, type Micros } from "@/lib/micros";
import { formatPortion } from "@/lib/nutrition";
import type { MealPortionsResponse } from "@/lib/portions";
import { formatQuantity } from "@/lib/units";
import { toLocal } from "@/lib/dates";
import { localName, mealName, type Meal, type MealSlot } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Color del chip de la franja (el mismo tono en claro y oscuro). */
const SLOT_TAG: Record<MealSlot, string> = {
  breakfast: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  morning_snack: "bg-lime-100 text-lime-900 dark:bg-lime-950 dark:text-lime-200",
  lunch: "bg-orange-100 text-orange-900 dark:bg-orange-950 dark:text-orange-200",
  afternoon_snack: "bg-pink-100 text-pink-900 dark:bg-pink-950 dark:text-pink-200",
  dinner: "bg-indigo-100 text-indigo-900 dark:bg-indigo-950 dark:text-indigo-200",
};

/** Porciones de la comida (API) — se piden al abrir el detalle y otra vez tras guardar cambios. */
function usePortions(mealId: string, version: number) {
  const [state, setState] = useState<{ key: string; data: MealPortionsResponse | null } | null>(null);
  const key = `${mealId}:${version}`;
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/meals/${mealId}/portions`, { cache: "no-store" })
      .then((res) => (res.ok ? (res.json() as Promise<MealPortionsResponse>) : Promise.reject(new Error(String(res.status)))))
      .then((data) => !cancelled && setState({ key, data }))
      .catch(() => !cancelled && setState({ key, data: null }));
    return () => {
      cancelled = true;
    };
  }, [mealId, key]);
  return state?.key === key ? state : null;
}

/**
 * Detalle de una comida (al tocarla en el calendario): foto, franja y hora, tu porción frente a tu meta de
 * esta comida (kcal, macros y micronutrientes), ingredientes, porciones de la familia y acciones.
 * "Editar ingredientes" abre el editor en el mismo drawer.
 */
export function MealActionsDrawer({
  meal, today, isParent, onClose, onEdit,
}: {
  meal: Meal | null;
  today: string;
  isParent: boolean;
  onClose: () => void;
  onEdit: (meal: Meal) => void;
}) {
  return (
    <Drawer open={!!meal} onOpenChange={(o) => !o && onClose()}>
      <DrawerContent className="h-[92dvh]">
        {meal && <MealDetail key={meal.id} meal={meal} today={today} isParent={isParent} onClose={onClose} onEdit={onEdit} />}
      </DrawerContent>
    </Drawer>
  );
}

function MealDetail({
  meal, today, isParent, onClose, onEdit,
}: {
  meal: Meal;
  today: string;
  isParent: boolean;
  onClose: () => void;
  onEdit: (m: Meal) => void;
}) {
  const t = useTranslations("calendar");
  const td = useTranslations("mealDetail");
  const ts = useTranslations("slots");
  const tr = useTranslations("recurrence");
  const tc = useTranslations("common");
  const tp = useTranslations("portions");
  const locale = useLocale();
  const [pending, start] = useTransition();
  const [scaling, startScaling] = useTransition();
  const [askScope, setAskScope] = useState(false);
  const [view, setView] = useState<"detail" | "editor">("detail");
  /** Sube tras guardar ingredientes o porciones: recarga los datos. */
  const [version, setVersion] = useState(0);
  // Porciones a cocinar (multiplicador de los ingredientes). Se guarda al cambiarlo; aquí es la fuente de verdad.
  const [scale, setScale] = useState(Number(meal.portion_scale) || 1);

  const portions = usePortions(meal.id, version);
  const items = useMealItems(meal, version);

  const editable = meal.status === "planned" || meal.status === "proposed";
  const canScale = isParent && !!meal.recipe_id && editable;
  const canEditItems = isParent && editable;
  const canComplete = isParent && meal.status === "planned" && meal.date <= today;

  function changeScale(next: number) {
    const previous = scale;
    setScale(next);
    startScaling(async () => {
      try {
        await setPortionScale(meal.id, next);
        toast.success(tp("scaleSaved"));
      } catch {
        setScale(previous);
        toast.error(tc("error"));
      }
    });
  }

  const run = (fn: () => Promise<unknown>, success?: string) =>
    start(async () => {
      try {
        await fn();
        if (success) toast.success(success);
        onClose();
      } catch {
        toast.error(tc("error"));
      }
    });

  function complete() {
    start(async () => {
      try {
        const report = await completeMeal(meal.id, locale);
        const lines = [
          report.used.length ? t("usedIngredients", { list: report.used.map((u) => `${u.name} (${u.amount})`).join(", ") }) : null,
          report.short.length ? t("shortIngredients", { list: report.short.join(", ") }) : null,
          report.missing.length ? t("missingIngredients", { list: report.missing.join(", ") }) : null,
        ].filter(Boolean);
        toast.success(t("completedToast"), { description: lines.join("\n"), duration: 6000 });
        onClose();
      } catch {
        toast.error(tc("error"));
      }
    });
  }

  function remove(scope: Scope) {
    setAskScope(false);
    run(() => deleteMeal(meal.id, scope));
  }

  if (view === "editor" && items) {
    return (
      <MealIngredientEditor
        meal={meal}
        scale={scale}
        portions={portions?.data ?? null}
        initial={items}
        onBack={() => setView("detail")}
        onSaved={() => {
          setVersion((v) => v + 1);
          setView("detail");
        }}
      />
    );
  }

  // La hora de la familia llega con las porciones; mientras tanto, la de la comida o la franja por defecto.
  const time = portions?.data?.time ?? mealTime(meal, DEFAULT_SLOT_TIMES);
  const date = new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", month: "short" }).format(toLocal(meal.date));
  const cooking = meal.recipe?.servings ? meal.recipe.servings * scale : null;
  const recurrence = meal.series?.recurrence ?? null;
  const fresh = items?.version === version;

  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-3 pb-4">
        {/* Foto + franja y hora */}
        <div className="relative">
          <RecipeImage
            src={meal.recipe?.image_url}
            emoji={meal.recipe?.emoji}
            recipeId={meal.recipe?.id}
            alt=""
            className="h-40 w-full rounded-2xl text-6xl"
          />
          <span className={cn("absolute top-2.5 left-2.5 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold shadow-sm", SLOT_TAG[meal.slot])}>
            <Clock className="size-3.5" />
            {td("slotTime", { slot: ts(meal.slot), time })}
          </span>
          <Button variant="secondary" size="icon" className="absolute top-2 right-2 size-8 rounded-full bg-background/80 backdrop-blur" onClick={onClose} aria-label={td("close")}>
            <X />
          </Button>
        </div>

        <DrawerTitle className="mt-3 text-left text-2xl leading-tight font-extrabold tracking-tight">{mealName(meal, locale)}</DrawerTitle>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
          <span className="capitalize">{date}</span>
          {cooking !== null && (
            <>
              <span aria-hidden>·</span>
              <span>{td("servings", { servings: formatQuantity(+cooking.toFixed(2)) })}</span>
            </>
          )}
          {recurrence && (
            <>
              <span aria-hidden>·</span>
              <span className="inline-flex items-center gap-1">
                <Repeat className="size-3.5" /> {tr(recurrence)}
              </span>
            </>
          )}
        </p>
        {meal.status === "proposed" && meal.proposer?.full_name && (
          <p className="mt-1 text-sm text-amber-700 dark:text-amber-400">{t("proposedBy", { name: meal.proposer.full_name })}</p>
        )}
        {meal.status === "completed" && (
          <p className="mt-1 inline-flex items-center gap-1 text-sm font-medium text-primary">
            <Check className="size-4" /> {t("completed")}
          </p>
        )}

        {meal.status !== "cancelled" && <YourPortion data={portions ? portions.data : undefined} />}

        {meal.status !== "cancelled" && (
          <Ingredients
            meal={meal}
            data={items}
            scale={scale}
            portion={portionOf(portions?.data ?? null)}
            canEdit={canEditItems && fresh}
            onEdit={() => setView("editor")}
          />
        )}

        {meal.status !== "cancelled" && (
          <details className="group mt-3 rounded-2xl border bg-card">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-3 text-sm font-semibold [&::-webkit-details-marker]:hidden">
              {td("familyPortions")}
              <ChevronDown className="size-4 text-muted-foreground transition-transform group-open:rotate-180" />
            </summary>
            <div className="px-1 pb-1">
              {portions ? (
                <PortionTable mealId={meal.id} scale={scale} canAdjust={canScale} onScale={changeScale} busy={scaling} data={portions.data} />
              ) : (
                <Skeleton className="h-36 w-full rounded-2xl" />
              )}
            </div>
          </details>
        )}

        <div className="mt-3 flex flex-col gap-2">
          {meal.recipe && (
            <Link href={`/recipes/${meal.recipe.slug}`} className={buttonVariants({ variant: "outline", size: "lg", className: "h-11" })}>
              <BookOpen /> {t("viewRecipe")}
            </Link>
          )}

          {isParent && meal.status === "proposed" && (
            <div className="grid grid-cols-2 gap-2">
              <Button size="lg" variant="outline" className="h-11" disabled={pending} onClick={() => run(() => reviewProposal(meal.id, false))}>
                <X /> {t("reject")}
              </Button>
              <Button size="lg" className="h-11" disabled={pending} onClick={() => run(() => reviewProposal(meal.id, true), tc("saved"))}>
                <Check /> {t("accept")}
              </Button>
            </div>
          )}

          {isParent && meal.status !== "completed" && (
            <div className="grid grid-cols-2 gap-2">
              <Button size="lg" variant="outline" className="h-11" disabled={pending} onClick={() => onEdit(meal)}>
                <Pencil /> {tc("edit")}
              </Button>
              <Button
                size="lg"
                variant="outline"
                className="h-11 text-destructive"
                disabled={pending}
                onClick={() => (meal.series_id ? setAskScope(true) : remove("one"))}
              >
                <Trash2 /> {tc("delete")}
              </Button>
            </div>
          )}
        </div>
      </div>

      {/* Pie fijo: las dos acciones principales. */}
      {(canComplete || canEditItems) && (
        <div className="flex shrink-0 gap-2 border-t bg-popover px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
          {canComplete && (
            <Button size="lg" variant={canEditItems ? "outline" : "default"} className="h-11 flex-1" disabled={pending} onClick={complete}>
              <Check /> {td("ate")}
            </Button>
          )}
          {canEditItems && (
            <Button size="lg" className="h-11 flex-1" disabled={!items || !fresh} onClick={() => setView("editor")}>
              <Pencil /> {td("editIngredients")}
            </Button>
          )}
        </div>
      )}

      <ScopeDialog open={askScope} action="delete" onCancel={() => setAskScope(false)} onChoose={remove} />
    </>
  );
}

/** Porción de quien mira (de la tabla de porciones). */
function portionOf(data: MealPortionsResponse | null): number | null {
  if (!data?.viewer) return null;
  return data.rows.find((r) => r.key === data.viewer!.key)?.portion ?? null;
}

const timesMicros = (m: Micros, factor: number): Micros => {
  const out: Micros = {};
  for (const k of MICRO_KEYS) if (m[k] != null) out[k] = m[k]! * factor;
  return out;
};

/** Tarjeta "Tu porción": kcal, macros y micros de tu porción frente a tu meta de esta comida. */
function YourPortion({ data }: { data: MealPortionsResponse | null | undefined }) {
  const td = useTranslations("mealDetail");
  const tp = useTranslations("portions");
  const tch = useTranslations("chef");
  const locale = useLocale();
  const nf = new Intl.NumberFormat(locale);

  if (data === undefined) return <Skeleton className="mt-3 h-36 w-full rounded-2xl" aria-label={tp("loading")} />;
  if (data === null) return <p className="mt-3 rounded-2xl border bg-card p-3 text-sm text-muted-foreground">{tp("error")}</p>;

  const viewer = data.viewer;
  const row = viewer ? data.rows.find((r) => r.key === viewer.key) : undefined;
  const portion = row?.portion ?? null;
  const perServing = data.kcalPerServing;

  if (perServing === null) {
    return (
      <section className="mt-3 rounded-2xl border bg-card p-3">
        <h3 className="text-sm font-bold">{td("yourPortion")}</h3>
        <p className="mt-1 text-sm text-muted-foreground">{td("noKcal")}</p>
      </section>
    );
  }

  const macros = data.macrosPerServing;
  const factor = portion ?? 1;
  const unit = portion === 1 ? tp("unitOne") : tp("unitMany");
  const keys = ["protein", "carbs", "fat"] as const;

  return (
    <section className="mt-3 rounded-2xl border bg-card p-3" aria-label={td("yourPortion")}>
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-sm font-bold">
          {portion !== null ? td("yourPortionKcal", { kcal: nf.format(row!.kcal ?? 0) }) : td("perServing", { kcal: nf.format(perServing) })}
          {!data.complete && <span className="font-normal text-muted-foreground"> ~</span>}
        </h3>
        {portion !== null && viewer?.mealKcal != null && (
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{td("mealTarget", { kcal: nf.format(viewer.mealKcal) })}</span>
        )}
      </div>
      {portion !== null && (
        <p className="text-xs text-muted-foreground">
          {td("portionCount", { portion: formatPortion(portion), unit })} · {td("perServing", { kcal: nf.format(perServing) })}
        </p>
      )}
      {portion === null && (
        <p className="mt-0.5 text-xs text-muted-foreground">
          {td("noTarget")}{" "}
          {row?.href && (
            <Link href={row.href} className="font-medium text-primary underline-offset-2 hover:underline">
              {td("completeData")}
            </Link>
          )}
        </p>
      )}

      {macros && (
        <div className="mt-3 space-y-1.5">
          {keys.map((k) => (
            <TargetBar
              key={k}
              label={tch(`macro.${k}Long`)}
              kind={k}
              value={macros[k] * factor}
              target={portion !== null ? (viewer?.mealMacros?.[k] ?? null) : null}
              unit="g"
            />
          ))}
        </div>
      )}

      <MicroChips
        className="mt-3"
        micros={data.microsPerServing ? timesMicros(data.microsPerServing, factor) : null}
        daily={portion !== null ? (viewer?.dailyMicros ?? null) : null}
        share={data.share}
        missing={data.microsMissing}
      />
      {!data.complete && <p className="mt-2 text-[11px] text-muted-foreground">{td("approx")}</p>}
    </section>
  );
}

/** Ingredientes del plato completo (× escala), con lo que te toca a ti y el stock. */
function Ingredients({
  meal, data, scale, portion, canEdit, onEdit,
}: {
  meal: Meal;
  data: Loaded | null;
  scale: number;
  portion: number | null;
  canEdit: boolean;
  onEdit: () => void;
}) {
  const td = useTranslations("mealDetail");
  const t = useTranslations("mealItems");
  const tu = useTranslations("units");
  const tc = useTranslations("common");
  const locale = useLocale();

  if (data && !data.items.length && !canEdit) return null;
  const servings = meal.recipe?.servings ?? null;

  return (
    <section className="mt-3 rounded-2xl border bg-card">
      <div className="flex items-center justify-between gap-2 px-3 pt-2.5">
        <div className="min-w-0">
          <h3 className="text-sm font-bold">
            {scale !== 1 ? td("ingredientsScaled", { scale: formatQuantity(+scale.toFixed(2)) }) : td("ingredients")}
          </h3>
          {data && data.source !== "recipe" && data.source !== "none" && meal.status !== "completed" && (
            <p className="text-xs text-muted-foreground">{data.source === "series" ? t("editedSeries") : t("edited")}</p>
          )}
        </div>
        {canEdit && (
          <Button variant="ghost" size="sm" className="text-primary" onClick={onEdit} disabled={!data}>
            {t("edit")} <ChevronRight />
          </Button>
        )}
      </div>
      {!data ? (
        <p className="px-3 py-3 text-sm text-muted-foreground">{tc("loading")}</p>
      ) : data.items.length === 0 ? (
        <p className="px-3 py-3 text-sm text-muted-foreground">{t("empty")}</p>
      ) : (
        <ul className="divide-y px-1 pb-1">
          {data.items.map((it) => {
            const amount = it.quantity && it.unit ? it.quantity * scale : null;
            // Lo tuyo: tu porción de las que rinde la receta (independiente de la escala).
            const mine = it.quantity && it.unit && servings && portion !== null ? roundQuantity((it.quantity * portion) / servings, it.unit) : null;
            return (
              <li key={it.food_id} className="flex items-center gap-2.5 px-2 py-2">
                <FoodImage src={it.food.image_url} emoji={it.food.emoji} alt="" className="size-8 rounded-lg text-lg" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate">
                    {localName(it.food, locale)}
                    {it.optional && <span className="ml-1 text-xs text-muted-foreground">({t("optional")})</span>}
                  </span>
                  {mine !== null && mine > 0 && (
                    <span className="block text-xs text-muted-foreground">{td("yourAmount", { amount: `${formatQuantity(mine)} ${tu(it.unit!)}` })}</span>
                  )}
                </span>
                <span className="shrink-0 text-sm font-medium text-muted-foreground tabular-nums">
                  {amount !== null ? `${formatQuantity(+amount.toFixed(3))} ${tu(it.unit!)}` : t("toTaste")}
                </span>
                {meal.status !== "completed" && <StockHint item={{ ...it, quantity: amount }} inventory={data.inventory} />}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
