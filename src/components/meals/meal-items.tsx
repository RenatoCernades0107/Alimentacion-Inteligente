"use client";

import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Check, Plus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FoodImage } from "@/components/food-image";
import { createClient } from "@/lib/supabase/client";
import { loadMealItems, stockFor, type MealItem, type MealItemsSource } from "@/lib/meal-items";
import { formatQuantity } from "@/lib/units";
import { localName, type Food, type Meal, type Unit } from "@/lib/types";

export type StockRow = { food_id: string | null; quantity: number; unit: Unit };
export type Loaded = { mealId: string; source: MealItemsSource; items: MealItem[]; inventory: StockRow[] };

export async function fetchStock(familyId: string, foodIds: string[]): Promise<StockRow[]> {
  if (!foodIds.length) return [];
  const { data } = await createClient()
    .from("inventory_items")
    .select("food_id, quantity, unit")
    .eq("family_id", familyId)
    .in("food_id", foodIds)
    .gt("quantity", 0);
  return (data ?? []) as StockRow[];
}

/**
 * Ingredientes efectivos de la comida + el stock de cada uno (se recarga al cambiar de comida o de `version`,
 * por ejemplo después de guardar cambios).
 */
export function useMealItems(meal: Pick<Meal, "id" | "family_id" | "status">, version = 0) {
  const [state, setState] = useState<(Loaded & { version: number }) | null>(null);
  const { id, family_id: familyId } = meal;
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { source, items } = await loadMealItems(createClient(), id);
      const inventory = await fetchStock(familyId, items.map((i) => i.food_id));
      if (!cancelled) setState({ mealId: id, source, items, inventory, version });
    })().catch(() => !cancelled && setState({ mealId: id, source: "none", items: [], inventory: [], version }));
    return () => {
      cancelled = true;
    };
  }, [id, familyId, version]);
  // Mientras se recarga se sigue mostrando lo anterior (`version` dice si está al día).
  return state?.mealId === id ? state : null;
}

/** Etiqueta de stock: ✓, "no hay" o "solo hay X". */
export function StockHint({ item, inventory }: { item: Pick<MealItem, "food_id" | "unit" | "quantity">; inventory: StockRow[] }) {
  const t = useTranslations("mealItems");
  const tu = useTranslations("units");
  const stock = stockFor(item, inventory);
  if (!stock.has) return <span className="shrink-0 text-xs font-medium text-orange-600">{t("notInStock")}</span>;
  if (item.quantity && item.unit && stock.amount !== null && stock.amount < item.quantity) {
    return (
      <span className="shrink-0 text-xs font-medium text-amber-700">
        {t("onlyHave", { amount: `${formatQuantity(+stock.amount.toFixed(2))} ${tu(item.unit)}` })}
      </span>
    );
  }
  return <Check className="size-4 shrink-0 text-primary" aria-label={t("inStock")} />;
}

function useDebounced<T>(value: T, ms: number) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

/** Buscador del catálogo de alimentos (genéricos + propios de la familia). */
export function FoodPicker({ onPick, onCancel }: { onPick: (f: Food) => void; onCancel: () => void }) {
  const t = useTranslations("mealItems");
  const tc = useTranslations("common");
  const locale = useLocale();
  const [query, setQuery] = useState("");
  const debounced = useDebounced(query.trim(), 250);
  const [results, setResults] = useState<{ q: string; foods: Food[] }>({ q: "", foods: [] });

  useEffect(() => {
    if (!debounced) return;
    let cancelled = false;
    createClient()
      .rpc("search_foods", { p_query: debounced, p_limit: 15 })
      .then(({ data }) => !cancelled && setResults({ q: debounced, foods: (data as Food[]) ?? [] }));
    return () => {
      cancelled = true;
    };
  }, [debounced]);

  const foods = results.q === debounced ? results.foods : [];
  const searching = !!debounced && results.q !== debounced;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 px-4 pt-2 pb-[calc(1rem+env(safe-area-inset-bottom))]">
      <div className="relative">
        <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("searchFood")}
          className="h-11 pl-9"
          enterKeyHint="search"
        />
      </div>
      <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto">
        {searching && <li className="p-2 text-sm text-muted-foreground">{tc("loading")}</li>}
        {!searching && debounced && foods.length === 0 && <li className="p-2 text-sm text-muted-foreground">{t("noResults")}</li>}
        {foods.map((f) => (
          <li key={f.id}>
            <button type="button" onClick={() => onPick(f)} className="flex w-full items-center gap-3 rounded-xl p-2 text-left active:bg-muted">
              <FoodImage src={f.image_url} emoji={f.emoji} alt="" className="size-10" />
              <span className="min-w-0 flex-1 truncate font-medium">{localName(f, locale)}</span>
              <Plus className="size-4 text-muted-foreground" />
            </button>
          </li>
        ))}
      </ul>
      <Button type="button" variant="ghost" size="lg" className="h-11" onClick={onCancel}>
        {tc("back")}
      </Button>
    </div>
  );
}
