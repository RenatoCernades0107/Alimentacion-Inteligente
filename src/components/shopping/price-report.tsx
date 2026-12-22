"use client";

import { useState } from "react";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { ArrowLeft, TrendingDown, TrendingUp } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { FoodImage } from "@/components/food-image";
import { daysBetween, parseDate } from "@/lib/dates";
import { formatSoles, PRICE_STORES, type PriceStore } from "@/lib/prices/pricing";
import { STORES } from "@/lib/stores";
import { cn } from "@/lib/utils";

export type ReportItem = {
  key: string;
  store: PriceStore;
  food: string;
  name: string;
  image: string | null;
  points: { day: string; price: number }[];
  /** Precio guardado hoy (null si hoy aún no se consultó). */
  today: number | null;
  last: { day: string; price: number } | null;
  avg: number | null;
  min: number | null;
  max: number | null;
  /** % desde el primer precio guardado. */
  change: number | null;
};

export function PriceReport({ items, today }: { items: ReportItem[]; today: string }) {
  const t = useTranslations("shopping");
  const [store, setStore] = useState<PriceStore | "all">("all");
  const shown = items.filter((i) => store === "all" || i.store === store);
  const stores = PRICE_STORES.filter((s) => items.some((i) => i.store === s));

  // Canasta: lo que costaría hoy una unidad de cada producto vs. su primer precio guardado.
  const comparable = shown.filter((i) => i.points.length > 1 && i.last);
  const basketNow = comparable.reduce((s, i) => s + i.last!.price, 0);
  const basketThen = comparable.reduce((s, i) => s + i.points[0].price, 0);
  const firstDay = comparable.length ? comparable.map((i) => i.points[0].day).sort()[0] : null;

  return (
    <div className="pb-6">
      <header className="flex items-center gap-2 pt-4 pb-3">
        <Link href="/shopping" aria-label={t("back")} className={buttonVariants({ variant: "ghost", size: "icon", className: "-ml-2 rounded-full" })}>
          <ArrowLeft />
        </Link>
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-bold tracking-tight">{t("reportTitle")}</h1>
          <p className="text-sm text-muted-foreground">{t("reportSubtitle")}</p>
        </div>
      </header>

      {items.length === 0 ? (
        <div className="rounded-2xl bg-muted p-4 text-sm text-muted-foreground">{t("reportEmpty")}</div>
      ) : (
        <>
          {stores.length > 1 && (
            <div className="mb-3 flex gap-2">
              {(["all", ...stores] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setStore(s)}
                  className={buttonVariants({ size: "sm", variant: store === s ? "default" : "outline", className: "rounded-full" })}
                >
                  {s === "all" ? t("allStores") : STORES[s].name}
                </button>
              ))}
            </div>
          )}

          {comparable.length > 0 && firstDay && (
            <section className="mb-4 rounded-2xl border bg-card p-4">
              <p className="text-sm text-muted-foreground">{t("basketTitle", { count: comparable.length })}</p>
              <div className="mt-1 flex items-baseline gap-3">
                <p className="text-3xl font-bold tabular-nums">{formatSoles(basketNow)}</p>
                <Change value={basketThen ? Math.round(((basketNow - basketThen) / basketThen) * 1000) / 10 : null} />
              </div>
              <p className="text-xs text-muted-foreground">{t("basketSince", { price: formatSoles(basketThen), days: daysBetween(firstDay, today) })}</p>
            </section>
          )}

          <ul className="space-y-3">
            {shown.map((i) => (
              <ReportCard key={i.key} item={i} />
            ))}
          </ul>
        </>
      )}
      <p className="mt-4 text-xs text-muted-foreground">{t("reportNote")}</p>
    </div>
  );
}

function Change({ value, className }: { value: number | null; className?: string }) {
  if (value === null) return null;
  const up = value > 0;
  const Icon = up ? TrendingUp : TrendingDown;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 text-sm font-semibold tabular-nums",
        value === 0 ? "text-muted-foreground" : up ? "text-red-600 dark:text-red-400" : "text-emerald-600 dark:text-emerald-400",
        className,
      )}
    >
      {value !== 0 && <Icon className="size-4" />}
      {up ? "+" : ""}
      {value}%
    </span>
  );
}

function ReportCard({ item }: { item: ReportItem }) {
  const t = useTranslations("shopping");
  const format = useFormatter();
  const date = (d: string) => format.dateTime(parseDate(d), { day: "numeric", month: "short", timeZone: "UTC" });
  return (
    <li className="rounded-2xl border bg-card p-3">
      <div className="flex items-start gap-3">
        <FoodImage src={item.image} alt={item.name} className="size-12 bg-white" />
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold text-muted-foreground">
            {item.food} · <span className={cn("rounded-full px-1.5 py-0.5 text-[10px]", STORES[item.store].className)}>{STORES[item.store].name}</span>
          </p>
          <p className="line-clamp-2 text-sm leading-tight">{item.name}</p>
        </div>
        <div className="shrink-0 text-right">
          <p className="text-lg font-bold tabular-nums">{item.last ? formatSoles(item.last.price) : "—"}</p>
          {item.last && item.today === null && <p className="text-[11px] text-muted-foreground">{date(item.last.day)}</p>}
          <Change value={item.change} className="text-xs" />
        </div>
      </div>
      {item.points.length > 1 && <Sparkline points={item.points} />}
      <dl className="mt-2 grid grid-cols-3 gap-2 text-center text-xs">
        <Fact label={t("avg")} value={item.avg} />
        <Fact label={t("min")} value={item.min} />
        <Fact label={t("max")} value={item.max} />
      </dl>
      <p className="mt-1 text-[11px] text-muted-foreground">
        {item.points.length ? t("recordedDays", { count: item.points.length, since: date(item.points[0].day) }) : t("noRecords")}
      </p>
    </li>
  );
}

function Fact({ label, value }: { label: string; value: number | null }) {
  return (
    <div className="rounded-lg bg-muted/60 py-1">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-semibold tabular-nums">{value === null ? "—" : formatSoles(value)}</dd>
    </div>
  );
}

/** Curva del precio en el tiempo (eje x por fecha, no por registro: los días sin dato no se aplastan). */
function Sparkline({ points }: { points: { day: string; price: number }[] }) {
  const W = 300;
  const H = 48;
  const first = points[0].day;
  const span = Math.max(1, daysBetween(first, points[points.length - 1].day));
  const prices = points.map((p) => p.price);
  const lo = Math.min(...prices);
  const hi = Math.max(...prices);
  const y = (p: number) => (hi === lo ? H / 2 : H - 4 - ((p - lo) / (hi - lo)) * (H - 8));
  const d = points.map((p, i) => `${i ? "L" : "M"}${((daysBetween(first, p.day) / span) * W).toFixed(1)},${y(p.price).toFixed(1)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="mt-2 h-12 w-full text-primary" preserveAspectRatio="none" aria-hidden>
      <path d={d} fill="none" stroke="currentColor" strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}
