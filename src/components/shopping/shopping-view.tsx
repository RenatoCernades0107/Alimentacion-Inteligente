"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { ArrowLeft, ChartLine, ChevronRight, FileDown, Store, TriangleAlert } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { FoodImage } from "@/components/food-image";
import { addDays, parseDate, startOfWeek } from "@/lib/dates";
import { CATEGORY_ORDER, formatAmount, type ShoppingEntry } from "@/lib/plan-pdf/shopping";
import type { PlanShopping } from "@/lib/plan-pdf/types";
import { choicePurchase, formatSoles, PRICE_STORES, type PriceStore } from "@/lib/prices/pricing";
import type { PricedChoice, ShoppingPrices } from "@/lib/prices/server";
import { STORES } from "@/lib/stores";
import type { Unit } from "@/lib/types";
import { cn } from "@/lib/utils";
import { ProductPicker } from "./product-picker";

const STORE_KEY = "shopping-store";
const week = (start: string) => Array.from({ length: 7 }, (_, i) => addDays(start, i));

export function ShoppingView({
  today,
  dates,
  store,
  shopping,
  prices,
}: {
  today: string;
  dates: string[];
  store: PriceStore | null;
  shopping: PlanShopping;
  prices: ShoppingPrices | null;
}) {
  const t = useTranslations("shopping");
  const tPdf = useTranslations("pdf");
  const tUnits = useTranslations("units");
  const format = useFormatter();
  const router = useRouter();
  const [picking, setPicking] = useState<ShoppingEntry | null>(null);
  const unitLabel = (u: Unit) => tUnits(u);
  const amounts = (list: ShoppingEntry["buy"]) => list.map((a) => formatAmount(a, unitLabel)).join(" + ");

  const href = (next: { dates?: string[]; store?: PriceStore | null }) => {
    const params = new URLSearchParams({ dates: (next.dates ?? dates).join(",") });
    const s = next.store === undefined ? store : next.store;
    if (s) params.set("store", s);
    return `/shopping?${params}`;
  };

  // Recuerda la última cadena elegida en este dispositivo.
  useEffect(() => {
    if (store) localStorage.setItem(STORE_KEY, store);
    else {
      const saved = localStorage.getItem(STORE_KEY);
      if (saved && (PRICE_STORES as readonly string[]).includes(saved) && !new URLSearchParams(location.search).has("store")) {
        router.replace(href({ store: saved as PriceStore }));
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store]);

  const thisWeek = startOfWeek(today);
  const presets = [
    { key: "thisWeek", days: week(thisWeek) },
    { key: "nextWeek", days: week(addDays(thisWeek, 7)) },
    { key: "next7", days: Array.from({ length: 7 }, (_, i) => addDays(today, i)) },
  ] as const;
  const same = (days: readonly string[]) => days.length === dates.length && days.every((d, i) => d === dates[i]);

  const buy = shopping.entries.filter((e) => e.status === "buy");
  const covered = shopping.entries.filter((e) => e.status === "covered");
  const basics = shopping.entries.filter((e) => e.status === "basic");

  // Total con los productos elegidos que tienen precio hoy.
  const priced = prices
    ? buy.map((e) => {
        const choice = prices.choices[e.foodId];
        return { entry: e, choice, purchase: choice ? choicePurchase(e.buy, choice, prices.gPerUnit[e.foodId] ?? null) : null };
      })
    : [];
  const total = priced.reduce((sum, p) => sum + (p.purchase?.total ?? 0), 0);
  const chosen = priced.filter((p) => p.choice).length;
  const withoutPrice = priced.filter((p) => p.choice && !p.purchase).length;
  const pdfHref = `/api/plan-pdf?${new URLSearchParams({ dates: dates.join(","), shopping: "1", plan: "0", ...(store ? { store } : {}) })}`;

  const period =
    dates.length === 1
      ? format.dateTime(parseDate(dates[0]), { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" })
      : format.dateTimeRange(parseDate(dates[0]), parseDate(dates[dates.length - 1]), { day: "numeric", month: "short", timeZone: "UTC" });

  return (
    <div className="pb-6">
      <header className="flex items-center gap-2 pt-4 pb-1">
        <Link href="/" aria-label={t("back")} className={buttonVariants({ variant: "ghost", size: "icon", className: "-ml-2 rounded-full" })}>
          <ArrowLeft />
        </Link>
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-bold tracking-tight">{t("title")}</h1>
          <p className="text-sm text-muted-foreground">
            {period} · {tPdf("mealsCount", { count: shopping.mealCount })}
          </p>
        </div>
        <a href={pdfHref} download className={buttonVariants({ variant: "outline", size: "sm", className: "rounded-full" })}>
          <FileDown /> PDF
        </a>
      </header>

      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 py-2">
        {presets.map((p) => (
          <Link key={p.key} href={href({ dates: [...p.days] })} replace className={buttonVariants({ size: "sm", variant: same(p.days) ? "default" : "outline", className: "shrink-0 rounded-full" })}>
            {t(p.key)}
          </Link>
        ))}
      </div>

      <section className="mt-2 space-y-2">
        <h2 className="flex items-center gap-1.5 text-sm font-semibold">
          <Store className="size-4" /> {t("store")}
        </h2>
        <div className="grid grid-cols-4 gap-2">
          <StoreChip active={!store} href={href({ store: null })} label={t("noStore")} onClick={() => localStorage.removeItem(STORE_KEY)} />
          {PRICE_STORES.map((s) => (
            <StoreChip key={s} active={store === s} href={href({ store: s })} label={STORES[s].name} className={STORES[s].className} />
          ))}
        </div>
      </section>

      {prices && buy.length > 0 && (
        <section className="mt-4 rounded-2xl border bg-card p-4">
          <div className="flex items-end justify-between gap-3">
            <div>
              <p className="text-sm text-muted-foreground">{t("estimatedTotal", { store: STORES[prices.store].name })}</p>
              <p className="text-3xl font-bold tabular-nums">{formatSoles(total)}</p>
            </div>
            <p className="text-right text-xs text-muted-foreground">
              {t("chosenCount", { chosen, total: buy.length })}
              <br />
              {t("pricesOf", { date: format.dateTime(parseDate(prices.day), { day: "numeric", month: "long", timeZone: "UTC" }) })}
            </p>
          </div>
          {(chosen < buy.length || withoutPrice > 0) && (
            <p className="mt-2 flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-400">
              <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
              {[chosen < buy.length && t("missingChoices", { count: buy.length - chosen }), withoutPrice > 0 && t("withoutPrice", { count: withoutPrice })]
                .filter(Boolean)
                .join(" ")}
            </p>
          )}
        </section>
      )}

      {buy.length === 0 ? (
        <div className="mt-6 rounded-2xl bg-primary/10 p-4 text-center">
          <p className="font-semibold">{tPdf("shoppingNothing")}</p>
          <p className="text-sm text-muted-foreground">{shopping.mealCount === 0 ? tPdf("shoppingNoMeals") : tPdf("shoppingHaveAll")}</p>
        </div>
      ) : (
        CATEGORY_ORDER.map((category) => {
          const entries = buy.filter((e) => e.category === category);
          if (!entries.length) return null;
          return (
            <section key={category} className="mt-6">
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{tPdf(`categories.${category}`)}</h2>
              <ul className="divide-y rounded-2xl border bg-card">
                {entries.map((e) => (
                  <EntryRow key={e.foodId} entry={e} amounts={amounts} prices={prices} onPick={() => setPicking(e)} />
                ))}
              </ul>
            </section>
          );
        })
      )}

      {covered.length > 0 && (
        <section className="mt-6">
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{tPdf("alreadyHave")}</h2>
          <p className="text-sm text-muted-foreground">{covered.map((e) => e.name).join(", ")}</p>
        </section>
      )}
      {basics.length > 0 && (
        <section className="mt-4">
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{tPdf("basics")}</h2>
          <p className="text-sm text-muted-foreground">
            {basics.map((e) => e.name).join(", ")}. {tPdf("basicsHint")}
          </p>
        </section>
      )}

      <Link href="/shopping/report" className="mt-6 flex items-center gap-3 rounded-2xl border bg-card p-4">
        <span className="flex size-10 items-center justify-center rounded-full bg-primary/10 text-primary">
          <ChartLine className="size-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">{t("reportTitle")}</span>
          <span className="block text-sm text-muted-foreground">{t("reportHint")}</span>
        </span>
        <ChevronRight className="size-5 text-muted-foreground" />
      </Link>

      {prices && picking && (
        <ProductPicker
          entry={picking}
          store={prices.store}
          current={prices.choices[picking.foodId]?.sku ?? null}
          gPerUnit={prices.gPerUnit[picking.foodId] ?? null}
          onClose={() => setPicking(null)}
          onChosen={() => {
            setPicking(null);
            router.refresh();
          }}
        />
      )}
    </div>
  );
}

function StoreChip({ active, href, label, className, onClick }: { active: boolean; href: string; label: string; className?: string; onClick?: () => void }) {
  return (
    <Link
      href={href}
      replace
      onClick={onClick}
      aria-current={active ? "true" : undefined}
      className={cn(
        "flex h-10 items-center justify-center rounded-xl border px-1 text-center text-xs font-semibold leading-tight",
        active ? cn("border-transparent ring-2 ring-primary", className ?? "bg-primary text-primary-foreground") : "bg-card text-muted-foreground",
      )}
    >
      {label}
    </Link>
  );
}

function EntryRow({
  entry,
  amounts,
  prices,
  onPick,
}: {
  entry: ShoppingEntry;
  amounts: (list: ShoppingEntry["buy"]) => string;
  prices: ShoppingPrices | null;
  onPick: () => void;
}) {
  const t = useTranslations("shopping");
  const tPdf = useTranslations("pdf");
  const format = useFormatter();
  const choice = prices?.choices[entry.foodId] ?? null;
  const options = prices?.optionCounts[entry.foodId] ?? 0;
  const purchase = prices && choice ? choicePurchase(entry.buy, choice, prices.gPerUnit[entry.foodId] ?? null) : null;

  return (
    <li className="p-3">
      <div className="flex items-baseline justify-between gap-2">
        <p className="min-w-0 font-medium">
          {entry.name}
          {entry.optional && <span className="text-sm font-normal text-muted-foreground"> ({tPdf("optional")})</span>}
        </p>
        <p className="shrink-0 text-sm font-semibold tabular-nums">{entry.buy.length ? amounts(entry.buy) : tPdf("toTaste")}</p>
      </div>
      <p className="truncate text-xs text-muted-foreground">{tPdf("usedIn", { meals: entry.meals.join(", ") })}</p>

      {prices &&
        (choice ? (
          <button type="button" onClick={onPick} className="mt-2 flex w-full items-center gap-3 rounded-xl bg-muted/60 p-2 text-left">
            <FoodImage src={choice.image} alt={choice.name} className="size-11 bg-white" />
            <span className="min-w-0 flex-1">
              <span className="line-clamp-2 text-sm leading-tight">{choice.name}</span>
              {purchase ? (
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  {purchase.kg !== null
                    ? t("byWeight", { kg: purchase.kg, price: formatSoles(choice.offer!.price) })
                    : t("packs", { count: purchase.packs!, price: formatSoles(choice.offer!.price) })}
                  {!purchase.exact && ` · ${t("approx")}`}
                </span>
              ) : (
                <span className="mt-0.5 block text-xs text-amber-700 dark:text-amber-400">{t("noPriceToday")}</span>
              )}
              <PriceFacts choice={choice} format={format} />
            </span>
            {purchase && <span className="shrink-0 text-base font-bold tabular-nums">{formatSoles(purchase.total)}</span>}
          </button>
        ) : options > 0 ? (
          <Button variant="outline" size="sm" className="mt-2 w-full justify-between rounded-xl" onClick={onPick}>
            {t("choose")} <span className="text-muted-foreground">{t("optionsCount", { count: options })}</span>
          </Button>
        ) : (
          <p className="mt-2 text-xs text-muted-foreground">{t("notSold", { store: STORES[prices.store].name })}</p>
        ))}
    </li>
  );
}

/** "Promedio S/ 4.70 (18 días) · Otras tiendas S/ 4.80" */
function PriceFacts({ choice, format }: { choice: PricedChoice; format: ReturnType<typeof useFormatter> }) {
  const t = useTranslations("shopping");
  const facts: string[] = [];
  if (choice.offer?.listPrice) facts.push(t("was", { price: formatSoles(choice.offer.listPrice) }));
  // Con un solo día guardado el promedio es el mismo precio de hoy: no aporta.
  if (choice.history && choice.history.days > 1) {
    facts.push(t("historyAvg", { price: formatSoles(choice.history.avg), since: format.dateTime(parseDate(choice.history.since), { day: "numeric", month: "short", timeZone: "UTC" }) }));
  }
  if (choice.storesAvg !== null) {
    facts.push(t("storesAvg", { price: formatSoles(choice.storesAvg), count: choice.otherStores.length + 1 }));
  }
  if (!facts.length) return null;
  return <span className="mt-0.5 block text-[11px] leading-snug text-muted-foreground">{facts.join(" · ")}</span>;
}
