"use client";

import { useMemo, useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import { ChevronLeft, Loader2, Minus, Plus, RotateCcw, Search, Sparkles, Trash2, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DrawerTitle } from "@/components/ui/drawer";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { FoodImage } from "@/components/food-image";
import { ScopeDialog } from "@/components/meals/scope-dialog";
import { FoodPicker, StockHint, fetchStock, type Loaded, type StockRow } from "@/components/meals/meal-items";
import { MicroChips, TargetBar } from "@/components/meals/meal-nutrition";
import { setMealItems, type Scope } from "@/app/actions/meals";
import { recommendMealItems } from "@/app/actions/meal-ai";
import {
  addFood, applyAdjustment, applySuggestion, dishRows, dishServings, dishTotals, isAdded, isApplied, isDirty, roundQuantity,
  scaleTotals, setRemoved, stepQuantity, toItemInputs, type EditorFood, type EditorRow, type MealSuggestion, type Totals,
} from "@/lib/meal-editor";
import { parseMicros } from "@/lib/micros";
import { formatPortion } from "@/lib/nutrition";
import type { MealPortionsResponse } from "@/lib/portions";
import { convert, formatQuantity, UNITS } from "@/lib/units";
import { localName, mealName, type Food, type Meal, type Unit } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Copia de `m` sin la clave `key`. */
const without = (m: Record<string, string>, key: string) => {
  const next = { ...m };
  delete next[key];
  return next;
};

const parseQty = (s: string) => {
  const q = Number(s.replace(",", "."));
  return s.trim() && Number.isFinite(q) && q > 0 ? q : null;
};

/**
 * Editor de ingredientes de una comida: cambia la receta de TODO el plato (para toda la familia).
 * Las cantidades son las del plato tal como se cocina (× la escala de porciones) y se guardan divididas
 * por la escala. Barras en vivo de la porción de quien mira frente a sus metas para esta comida, y la
 * recomendación de la IA solo al tocar "Recomendar". Nada se guarda hasta "Guardar".
 */
export function MealIngredientEditor({
  meal, scale, portions, initial, onBack, onSaved,
}: {
  meal: Meal;
  scale: number;
  portions: MealPortionsResponse | null;
  initial: Loaded;
  onBack: () => void;
  onSaved: () => void;
}) {
  const t = useTranslations("mealEditor");
  const tmi = useTranslations("mealItems");
  const tp = useTranslations("portions");
  const tch = useTranslations("chef");
  const tu = useTranslations("units");
  const tc = useTranslations("common");
  const locale = useLocale();
  const nf = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 });

  const start = useMemo(() => dishRows(initial.items, scale), [initial.items, scale]);
  const [rows, setRows] = useState<EditorRow[]>(start);
  /** Texto mientras se escribe una cantidad (por alimento); al salir del campo se vuelve a formatear. */
  const [typing, setTyping] = useState<Record<string, string>>({});
  const [inventory, setInventory] = useState<StockRow[]>(initial.inventory);
  const [adding, setAdding] = useState(false);
  const [suggestion, setSuggestion] = useState<MealSuggestion | null>(null);
  const [thinking, startThinking] = useTransition();
  const [saving, startSaving] = useTransition();
  const [askScope, setAskScope] = useState<null | "save" | "reset">(null);
  const [askDiscard, setAskDiscard] = useState(false);

  // Porciones estándar del plato y la porción de quien mira (fija: la que le toca hoy, para ver el efecto).
  const fallbackServings = portions ? portions.rows.filter((r) => r.state === "ok").length || portions.rows.length : 1;
  const servings = dishServings(meal.recipe?.servings, scale, fallbackServings);
  const viewer = portions?.viewer ?? null;
  const myPortion = portions?.rows.find((r) => r.key === viewer?.key)?.portion ?? null;
  const factor = (myPortion ?? 1) / servings;

  const now = scaleTotals(dishTotals(rows), factor);
  const before = useMemo(() => scaleTotals(dishTotals(start), factor), [start, factor]);
  const dirty = isDirty(rows, start);

  const update = (foodId: string, patch: Partial<EditorRow>) => setRows((rs) => rs.map((r) => (r.food_id === foodId ? { ...r, ...patch } : r)));

  function changeUnit(row: EditorRow, unit: Unit) {
    // Si las unidades son compatibles (g↔kg, ml↔l) se convierte la cantidad.
    const q = row.quantity != null ? convert(row.quantity, row.unit, unit) : null;
    update(row.food_id, { unit, quantity: q != null ? +q.toFixed(3) : row.quantity });
    setTyping((m) => without(m, row.food_id));
  }

  function add(food: Food | EditorFood, quantity: number | null = null, unit?: Unit) {
    const f: EditorFood = { ...(food as EditorFood), micros_100g: parseMicros((food as EditorFood).micros_100g) };
    if (rows.some((r) => r.food_id === f.id && !r.removed)) {
      toast(tmi("alreadyAdded", { name: localName(f, locale) }));
    } else {
      const u = unit ?? f.default_unit ?? "unit";
      setRows((rs) => addFood(rs, f, quantity ?? (u === "g" || u === "ml" ? 100 : 1), u));
      fetchStock(meal.family_id, [f.id]).then((s) => setInventory((inv) => [...inv, ...s])).catch(() => {});
    }
    setAdding(false);
  }

  function recommend() {
    startThinking(async () => {
      try {
        const res = await recommendMealItems({ mealId: meal.id, locale: locale === "en" ? "en" : "es", items: toItemInputsForAi(rows) });
        if (!res.ok) {
          toast.error(res.error === "no_ai" ? t("noAi") : t("aiError"));
          return;
        }
        const s = res.suggestion;
        if (!s.adjustments.length && !s.removals.length && !s.additions.length) toast(t("nothingToSuggest"));
        setSuggestion(s);
      } catch {
        toast.error(t("aiError"));
      }
    });
  }

  function persist(kind: "save" | "reset", scope: Scope) {
    startSaving(async () => {
      try {
        await setMealItems(meal.id, kind === "save" ? toItemInputs(rows, scale) : null, scope);
        toast.success(tc("saved"));
        onSaved();
      } catch {
        toast.error(tc("error"));
      }
    });
  }

  function request(kind: "save" | "reset") {
    if (meal.series_id) setAskScope(kind);
    else persist(kind, "one");
  }

  const pending = suggestion
    ? suggestion.adjustments.some((a) => !isApplied(rows, a)) ||
      suggestion.removals.some((r) => rows.some((x) => x.food_id === r.food_id && !x.removed)) ||
      suggestion.additions.some((a) => !isAdded(rows, a))
    : false;

  if (adding) {
    return (
      <>
        <DrawerTitle className="sr-only">{tmi("add")}</DrawerTitle>
        <FoodPicker onPick={(f) => add(f)} onCancel={() => setAdding(false)} />
      </>
    );
  }

  const fmtAmount = (q: number, unit: Unit) => `${formatQuantity(+q.toFixed(2))} ${tu(unit)}`;
  const targets = viewer?.mealMacros && myPortion != null ? viewer.mealMacros : null;
  const kcalTarget = myPortion != null ? (viewer?.mealKcal ?? null) : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Encabezado */}
      <div className="flex shrink-0 items-center gap-1 px-2 pt-3 pb-1">
        <Button variant="ghost" size="icon" onClick={() => (dirty ? setAskDiscard(true) : onBack())} aria-label={t("back")}>
          <ChevronLeft className="size-5" />
        </Button>
        <div className="min-w-0 flex-1">
          <DrawerTitle className="truncate text-lg font-bold">{t("title")}</DrawerTitle>
          <p className="truncate text-xs text-muted-foreground">
            {t("subtitle", { name: mealName(meal, locale), servings: formatQuantity(+servings.toFixed(2)) })}
          </p>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-4">
        {/* Barras en vivo + IA */}
        <section className="mx-3 mt-1 rounded-2xl border border-violet-200 bg-linear-to-br from-violet-50 via-fuchsia-50 to-orange-50 p-3 dark:border-violet-900/60 dark:from-violet-950/40 dark:via-fuchsia-950/30 dark:to-orange-950/20">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold text-violet-700 dark:text-violet-300">
              {myPortion != null
                ? t("yourPortion", { portion: `${formatPortion(myPortion)} ${myPortion === 1 ? tp("unitOne") : tp("unitMany")}` })
                : t("perServing")}
            </h3>
            <Button
              size="sm"
              className="h-8 gap-1 rounded-full bg-linear-to-br from-violet-600 via-fuchsia-600 to-orange-500 text-white hover:opacity-90"
              onClick={recommend}
              disabled={thinking || !rows.some((r) => !r.removed)}
            >
              {thinking ? <Loader2 className="animate-spin" /> : <Sparkles />}
              {thinking ? t("recommending") : t("recommend")}
            </Button>
          </div>
          {myPortion == null && <p className="mt-1 text-[11px] text-muted-foreground">{t("noTargets")}</p>}
          <div className="mt-2 space-y-1.5">
            <TargetBar label={t("kcal")} kind="kcal" value={now.kcal} before={before.kcal} target={kcalTarget} unit="" missing={!now.kcalComplete} />
            <TargetBar label={tch("macro.proteinLong")} kind="protein" value={now.protein} before={before.protein} target={targets?.protein ?? null} unit="g" missing={!now.macrosComplete} />
            <TargetBar label={tch("macro.carbsLong")} kind="carbs" value={now.carbs} before={before.carbs} target={targets?.carbs ?? null} unit="g" missing={!now.macrosComplete} />
            <TargetBar label={tch("macro.fatLong")} kind="fat" value={now.fat} before={before.fat} target={targets?.fat ?? null} unit="g" missing={!now.macrosComplete} />
          </div>
          <MicroChips
            className="mt-2.5"
            micros={now.counted ? now.micros : null}
            daily={myPortion != null ? (viewer?.dailyMicros ?? null) : null}
            share={portions?.share ?? 0.3}
            missing={now.microsMissing}
          />
          {suggestion?.summary ? (
            <div className="mt-2.5 rounded-xl bg-background/70 p-2.5" aria-live="polite">
              <p className="flex items-center gap-1 text-xs font-bold text-violet-700 dark:text-violet-300">
                <Sparkles className="size-3.5" /> {t("aiTitle")}
              </p>
              <p className="mt-0.5 text-xs leading-snug">{suggestion.summary}</p>
              <p className="mt-1 text-[10px] text-muted-foreground">{t("aiDisclaimer")}</p>
            </div>
          ) : (
            !suggestion && <p className="mt-2 text-[11px] text-muted-foreground">{t("recommendHint")}</p>
          )}
        </section>

        <p className="px-4 pt-3 text-[11px] text-muted-foreground">{t("hint")}</p>

        {/* Ingredientes */}
        <h3 className="px-4 pt-3 pb-1 text-[11px] font-bold tracking-wide text-muted-foreground uppercase">{tmi("title")}</h3>
        <ul className="divide-y border-y">
          {rows.length === 0 && <li className="p-4 text-center text-sm text-muted-foreground">{tmi("emptyEditor")}</li>}
          {rows.map((r) => {
            const name = localName(r.food, locale);
            const per = scaleTotals(dishTotals([{ ...r, optional: false, removed: false }]), 1 / servings);
            const adj = suggestion?.adjustments.find((a) => a.food_id === r.food_id);
            const rem = suggestion?.removals.find((x) => x.food_id === r.food_id);
            if (r.removed) {
              return (
                <li key={r.food_id} className="flex items-center gap-2.5 px-3 py-2 opacity-60">
                  <FoodImage src={r.food.image_url} emoji={r.food.emoji} alt="" className="size-9 rounded-lg text-xl grayscale" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium line-through">{name}</div>
                    <div className="text-xs text-muted-foreground">{t("removed")}</div>
                  </div>
                  <Button variant="ghost" size="sm" onClick={() => update(r.food_id, { removed: false })} aria-label={t("undoRemove", { name })}>
                    <Undo2 /> {t("undo")}
                  </Button>
                </li>
              );
            }
            const text = typing[r.food_id] ?? (r.quantity != null ? formatQuantity(+r.quantity.toFixed(3)) : "");
            return (
              <li key={r.food_id} className="px-3 py-2.5">
                <div className="flex items-start gap-2.5">
                  <FoodImage src={r.food.image_url} emoji={r.food.emoji} alt="" className="mt-0.5 size-9 rounded-lg text-xl" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate font-semibold">{name}</span>
                      {r.optional && <span className="shrink-0 text-xs text-muted-foreground">({tmi("optional")})</span>}
                      <StockHint item={{ food_id: r.food_id, unit: r.quantity != null ? r.unit : null, quantity: r.quantity }} inventory={inventory} />
                    </div>
                    <div className="text-xs text-muted-foreground tabular-nums">
                      {r.quantity == null
                        ? tmi("toTaste")
                        : !per.kcalComplete
                          ? t("noData")
                          : per.macrosComplete
                            ? t("rowInfoMacros", { kcal: nf.format(per.kcal), protein: nf.format(per.protein) })
                            : t("rowInfo", { kcal: nf.format(per.kcal) })}
                      {r.quantity != null && servings > 1 && ` · ${t("perPerson", { amount: fmtAmount(roundQuantity(r.quantity / servings, r.unit) || r.quantity / servings, r.unit) })}`}
                    </div>
                    {adj && !isApplied(rows, adj) && (
                      <SuggestionChip
                        up={r.quantity == null || adj.quantity > r.quantity}
                        label={`${fmtAmount(adj.quantity, adj.unit)}${adj.reason ? ` · ${adj.reason}` : ""}`}
                        aria={t("applySuggestion", { amount: fmtAmount(adj.quantity, adj.unit), reason: adj.reason })}
                        onClick={() => {
                          setRows((rs) => applyAdjustment(rs, adj));
                          setTyping((m) => without(m, r.food_id));
                        }}
                      />
                    )}
                    {rem && (
                      <SuggestionChip
                        up={false}
                        label={`${t("suggestRemove")}${rem.reason ? ` · ${rem.reason}` : ""}`}
                        aria={t("applySuggestion", { amount: t("suggestRemove"), reason: rem.reason })}
                        onClick={() => setRows((rs) => setRemoved(rs, r.food_id, true))}
                      />
                    )}
                  </div>
                  <Button type="button" variant="ghost" size="icon" className="-mr-1 shrink-0" onClick={() => update(r.food_id, { removed: true })} aria-label={tmi("remove", { name })}>
                    <Trash2 className="text-muted-foreground" />
                  </Button>
                </div>
                {/* Cantidad: − / número / unidad / + */}
                <div className="mt-2 flex items-center gap-2 pl-11">
                  <div className="flex h-9 items-center overflow-hidden rounded-xl border">
                    <button
                      type="button"
                      className="flex h-full w-9 items-center justify-center text-muted-foreground active:bg-muted disabled:opacity-40"
                      aria-label={t("less", { name })}
                      disabled={r.quantity == null}
                      onClick={() => {
                        update(r.food_id, { quantity: stepQuantity(r.quantity, r.unit, -1) });
                        setTyping((m) => without(m, r.food_id));
                      }}
                    >
                      <Minus className="size-4" />
                    </button>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={text}
                      placeholder={tmi("toTaste")}
                      aria-label={tmi("quantity", { name })}
                      className="h-full w-16 border-x bg-transparent text-center text-sm font-bold tabular-nums outline-none focus-visible:bg-muted/60"
                      onFocus={(e) => e.currentTarget.select()}
                      onChange={(e) => {
                        const v = e.target.value;
                        setTyping((m) => ({ ...m, [r.food_id]: v }));
                        // Recalcula en vivo mientras se escribe; vacío = al gusto.
                        update(r.food_id, { quantity: parseQty(v) });
                      }}
                      onBlur={() => setTyping((m) => without(m, r.food_id))}
                      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                    />
                    <button
                      type="button"
                      className="flex h-full w-9 items-center justify-center text-muted-foreground active:bg-muted"
                      aria-label={t("more", { name })}
                      onClick={() => {
                        update(r.food_id, { quantity: stepQuantity(r.quantity, r.unit, 1) });
                        setTyping((m) => without(m, r.food_id));
                      }}
                    >
                      <Plus className="size-4" />
                    </button>
                  </div>
                  <select
                    value={r.unit}
                    onChange={(e) => changeUnit(r, e.target.value as Unit)}
                    aria-label={tmi("unit", { name })}
                    className="h-9 rounded-xl border bg-transparent px-2 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                  >
                    {UNITS.map((u) => (
                      <option key={u} value={u}>
                        {tu(u)}
                      </option>
                    ))}
                  </select>
                </div>
              </li>
            );
          })}
        </ul>

        {/* Añadidos que sugiere la IA */}
        {suggestion && suggestion.additions.some((a) => !isAdded(rows, a)) && (
          <>
            <h3 className="flex items-center gap-1 px-4 pt-3 pb-1 text-[11px] font-bold tracking-wide text-violet-700 uppercase dark:text-violet-300">
              <Sparkles className="size-3.5" /> {t("suggestAdd")}
            </h3>
            <ul>
              {suggestion.additions
                .filter((a) => !isAdded(rows, a))
                .map((a) => {
                  const name = localName(a.food, locale);
                  const per = scaleTotals(dishTotals(dishRows([{ food_id: a.food.id, food: a.food, quantity: a.quantity, unit: a.unit, optional: false }], 1)), 1 / servings);
                  return (
                    <li key={a.food.id} className="flex items-center gap-2.5 px-3 py-1.5">
                      <FoodImage src={a.food.image_url} emoji={a.food.emoji} alt="" className="size-9 rounded-lg text-xl" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-semibold">
                          {name} · {fmtAmount(a.quantity, a.unit)}
                        </div>
                        <div className="truncate text-xs font-medium text-violet-700 dark:text-violet-300">
                          {a.reason}
                          {per.kcalComplete && ` · ${t("rowInfo", { kcal: nf.format(per.kcal) })}`}
                        </div>
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        className="shrink-0 rounded-full border-dashed border-violet-400 text-violet-700 dark:text-violet-300"
                        onClick={() => add(a.food, a.quantity, a.unit)}
                        aria-label={t("addFood", { name })}
                      >
                        <Plus /> {t("add")}
                      </Button>
                    </li>
                  );
                })}
            </ul>
          </>
        )}

        <div className="px-3 pt-3">
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="flex h-11 w-full items-center gap-2 rounded-xl bg-muted px-3 text-sm text-muted-foreground active:bg-muted/70"
          >
            <Search className="size-4" /> {t("addOther")}
          </button>
        </div>
      </div>

      {/* Pie fijo */}
      <div className="shrink-0 border-t bg-popover px-3 pt-2.5 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
        <TotalLine label={myPortion != null ? t("totalYours") : t("totalServing")} before={before} now={now} target={kcalTarget} />
        <div className="mt-2 flex gap-2">
          {(initial.source === "meal" || initial.source === "series") && !dirty && (
            <Button type="button" variant="ghost" size="lg" className="h-11" disabled={saving} onClick={() => request("reset")} aria-label={tmi("reset")}>
              <RotateCcw /> <span className="hidden min-[380px]:inline">{tmi("reset")}</span>
            </Button>
          )}
          {pending && (
            <Button
              type="button"
              variant="outline"
              size="lg"
              className="h-11 flex-1"
              onClick={() => {
                setRows((rs) => applySuggestion(rs, suggestion!));
                setTyping({});
                toast.success(t("applied"));
              }}
            >
              <Sparkles /> {t("applyAll")}
            </Button>
          )}
          <Button type="button" size="lg" className="h-11 flex-1 text-base" disabled={saving || !dirty} onClick={() => request("save")}>
            {saving && <Loader2 className="animate-spin" />}
            {tc("save")}
          </Button>
        </div>
      </div>

      <ScopeDialog
        open={askScope !== null}
        action="edit"
        onCancel={() => setAskScope(null)}
        onChoose={(scope) => {
          const kind = askScope ?? "save";
          setAskScope(null);
          persist(kind, scope);
        }}
      />
      <AlertDialog open={askDiscard} onOpenChange={(o) => !o && setAskDiscard(false)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("discardTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("discardBody")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button variant="outline" onClick={() => setAskDiscard(false)}>
              {t("keepEditing")}
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setAskDiscard(false);
                onBack();
              }}
            >
              {t("discard")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** Lo que se manda a la IA: las filas visibles con cantidades del plato completo. */
function toItemInputsForAi(rows: EditorRow[]) {
  return rows.filter((r) => !r.removed).map((r) => ({ food_id: r.food_id, quantity: r.quantity, unit: r.unit, optional: r.optional }));
}

function SuggestionChip({ up, label, aria, onClick }: { up: boolean; label: string; aria: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={aria}
      className={cn(
        "mt-1 inline-flex max-w-full items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold active:scale-95",
        up ? "bg-violet-100 text-violet-800 dark:bg-violet-950/60 dark:text-violet-300" : "bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-300",
      )}
    >
      <Sparkles className="size-3 shrink-0" />
      <span className="truncate">{label}</span>
    </button>
  );
}

function TotalLine({ label, before, now, target }: { label: string; before: Totals; now: Totals; target: number | null }) {
  const t = useTranslations("mealEditor");
  const locale = useLocale();
  const nf = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 });
  const changed = Math.round(before.kcal) !== Math.round(now.kcal);
  return (
    <div className="flex items-baseline justify-between gap-2 text-xs text-muted-foreground">
      <span>{label}</span>
      <span className="tabular-nums">
        {changed && <s className="opacity-70">{nf.format(before.kcal)}</s>}
        {changed && " → "}
        <b className="text-foreground">
          {now.kcalComplete ? "" : "~"}
          {t("totalLine", { kcal: nf.format(now.kcal) })}
        </b>
        {target != null && ` · ${t("totalTarget", { kcal: nf.format(target) })}`}
      </span>
    </div>
  );
}
