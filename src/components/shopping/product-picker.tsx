"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Check, ExternalLink, LoaderCircle, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { Input } from "@/components/ui/input";
import { FoodImage } from "@/components/food-image";
import { chooseProduct, getStoreOptions } from "@/app/actions/shopping";
import { formatAmount, type ShoppingEntry } from "@/lib/plan-pdf/shopping";
import { formatSoles, productSize, purchaseFor, unitPrice, type PriceStore } from "@/lib/prices/pricing";
import type { StoreOption } from "@/lib/prices/server";
import { STORES } from "@/lib/stores";
import type { Unit } from "@/lib/types";
import { cn } from "@/lib/utils";

type Sort = "total" | "unit";

const fold = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/** Cajón para elegir qué producto comprar de un alimento en una cadena; muestra el precio de hoy de cada uno. */
export function ProductPicker({
  entry,
  store,
  current,
  gPerUnit,
  onClose,
  onChosen,
}: {
  entry: ShoppingEntry;
  store: PriceStore;
  current: string | null;
  gPerUnit: number | null;
  onClose: () => void;
  onChosen: () => void;
}) {
  const t = useTranslations("shopping");
  const tUnits = useTranslations("units");
  const [options, setOptions] = useState<StoreOption[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<Sort>("total");
  const [saving, startSaving] = useTransition();
  const [savingSku, setSavingSku] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getStoreOptions(entry.foodId, store).then((res) => {
      if (cancelled) return;
      if (res.ok) setOptions(res.options);
      else setFailed(true);
    });
    return () => {
      cancelled = true;
    };
  }, [entry.foodId, store]);

  const rows = useMemo(() => {
    const q = fold(query.trim());
    return (options ?? [])
      .filter((o) => !q || fold(`${o.name} ${o.brand ?? ""}`).includes(q))
      .map((o) => {
        const size = productSize(o, o.offer);
        return {
          option: o,
          purchase: o.offer ? purchaseFor(entry.buy, size, o.offer.price, gPerUnit) : null,
          unit: o.offer ? unitPrice(size, o.offer.price) : null,
        };
      })
      .sort((a, b) => {
        // Sin precio hoy (sin stock), al final.
        if (!a.purchase || !b.purchase) return Number(!a.purchase) - Number(!b.purchase);
        if (sort === "unit") return (a.unit?.value ?? Infinity) - (b.unit?.value ?? Infinity) || a.purchase.total - b.purchase.total;
        return a.purchase.total - b.purchase.total;
      });
  }, [options, query, sort, entry.buy, gPerUnit]);

  function choose(sku: string | null) {
    setSavingSku(sku ?? "");
    startSaving(async () => {
      const res = await chooseProduct(entry.foodId, store, sku);
      if (!res.ok) {
        toast.error(t("chooseError"));
        setSavingSku(null);
        return;
      }
      onChosen();
    });
  }

  const unitLabel = (u: Unit) => tUnits(u);
  const perLabel = { kg: tUnits("kg"), l: tUnits("l"), unit: tUnits("unit") };

  return (
    <Drawer open onOpenChange={(open) => !open && onClose()}>
      <DrawerContent className="max-h-[92dvh]">
        <DrawerHeader className="text-left">
          <DrawerTitle className="text-lg">{t("pickTitle", { food: entry.name })}</DrawerTitle>
          <DrawerDescription className="text-left">
            {STORES[store].name}
            {entry.buy.length > 0 && ` · ${t("youNeed", { amount: entry.buy.map((a) => formatAmount(a, unitLabel)).join(" + ") })}`}
          </DrawerDescription>
        </DrawerHeader>

        <div className="flex flex-col gap-2 px-4">
          <div className="relative">
            <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("searchPlaceholder")} className="h-10 pl-9" />
          </div>
          <div className="flex gap-2">
            {(["total", "unit"] as const).map((s) => (
              <Button key={s} size="sm" variant={sort === s ? "default" : "outline"} className="rounded-full" onClick={() => setSort(s)}>
                {t(s === "total" ? "sortTotal" : "sortUnit")}
              </Button>
            ))}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
          {failed ? (
            <p className="py-8 text-center text-sm text-muted-foreground">{t("optionsError")}</p>
          ) : !options ? (
            <p className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
              <LoaderCircle className="size-4 animate-spin" /> {t("loadingPrices", { store: STORES[store].name })}
            </p>
          ) : rows.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">{t("noOptions")}</p>
          ) : (
            <ul className="space-y-2">
              {rows.map(({ option: o, purchase, unit }) => {
                const selected = o.sku === current;
                return (
                  <li key={o.sku}>
                    <div className={cn("flex items-center gap-3 rounded-2xl border bg-card p-2.5", selected && "border-primary ring-1 ring-primary")}>
                      <FoodImage src={o.image} alt={o.name} className="size-14 bg-white" />
                      <div className="min-w-0 flex-1">
                        <p className="line-clamp-2 text-sm leading-tight">{o.name}</p>
                        {o.offer ? (
                          <p className="mt-1 text-xs text-muted-foreground">
                            <span className="font-semibold text-foreground">{formatSoles(o.offer.price)}</span>
                            {o.offer.perKg && ` / ${tUnits("kg")}`}
                            {o.offer.listPrice && <span className="ml-1 line-through">{formatSoles(o.offer.listPrice)}</span>}
                            {unit && !o.offer.perKg && ` · ${formatSoles(unit.value)} / ${perLabel[unit.per]}`}
                          </p>
                        ) : (
                          <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">{t("noPriceToday")}</p>
                        )}
                        {purchase && (
                          <p className="text-xs text-muted-foreground">
                            {purchase.kg !== null ? t("takeKg", { kg: purchase.kg }) : t("takePacks", { count: purchase.packs! })}
                            {" → "}
                            <span className="font-semibold text-foreground">{formatSoles(purchase.total)}</span>
                            {!purchase.exact && ` (${t("approx")})`}
                          </p>
                        )}
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <Button size="sm" variant={selected ? "default" : "outline"} className="rounded-full" disabled={saving} onClick={() => choose(o.sku)}>
                          {saving && savingSku === o.sku ? <LoaderCircle className="animate-spin" /> : selected ? <Check /> : null}
                          {selected ? t("chosen") : t("pick")}
                        </Button>
                        {o.url && (
                          <a href={o.url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-0.5 text-[11px] text-muted-foreground underline-offset-2 hover:underline">
                            {t("seeInStore")} <ExternalLink className="size-3" />
                          </a>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {current && (
            <Button variant="ghost" className="mt-3 w-full" disabled={saving} onClick={() => choose(null)}>
              {t("clearChoice")}
            </Button>
          )}
        </div>
      </DrawerContent>
    </Drawer>
  );
}
