"use client";

import { useLocale, useTranslations } from "next-intl";
import { MACRO_COLOR } from "@/components/chef/macros";
import { MICROS, type MicroKey, type Micros } from "@/lib/micros";
import { microTone, type MicroTone } from "@/lib/meal-editor";
import { cn } from "@/lib/utils";

const TONE: Record<MicroTone, string> = {
  good: "bg-green-100 text-green-800 dark:bg-green-950/60 dark:text-green-300",
  ok: "bg-muted text-foreground/80",
  low: "bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-300",
  high: "bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300",
};

/**
 * Chips de micronutrientes: qué % de la meta DIARIA cubre la porción. Verde si cubre bien lo que le toca a
 * esta comida, ámbar si se queda corto, rojo si el sodio se pasa. Sin datos se dice "sin datos" (nunca 0 %).
 */
export function MicroChips({
  micros, daily, share, missing, className,
}: {
  /** Cantidad de cada micro en la porción (null = no se puede calcular). */
  micros: Micros | null;
  daily: Record<MicroKey, number> | null;
  share: number;
  /** Ingredientes obligatorios sin datos de micros. */
  missing: number;
  className?: string;
}) {
  const t = useTranslations("mealDetail");
  const tm = useTranslations("micros");
  if (!daily || !micros) return null;
  const chips = MICROS.filter((m) => micros[m.key] != null && daily[m.key] > 0).map((m) => {
    const fraction = micros[m.key]! / daily[m.key];
    return { key: m.key, pct: Math.round(fraction * 100), tone: microTone(m.key, fraction, share) };
  });
  if (!chips.length) return <p className={cn("text-xs text-muted-foreground", className)}>{t("microsNoData")}</p>;
  return (
    <div className={className}>
      <ul className="flex flex-wrap gap-1.5" aria-label={tm("title")}>
        {chips.map((c) => (
          <li
            key={c.key}
            className={cn("rounded-full px-2 py-1 text-[11px] leading-none font-semibold tabular-nums", TONE[c.tone])}
            aria-label={t("microAria", { name: tm(c.key), pct: c.pct }) + (c.tone === "high" ? ` (${t("microHigh")})` : "")}
          >
            {t("microChip", { name: tm(`short.${c.key}`), pct: c.pct })}
          </li>
        ))}
      </ul>
      <p className="mt-1.5 text-[11px] text-muted-foreground">
        {t("microsHint")}
        {missing > 0 && ` ${t("microsPartial", { count: missing })}`}
      </p>
    </div>
  );
}

type BarKey = "kcal" | "protein" | "carbs" | "fat";
const BAR_COLOR: Record<BarKey, string> = { kcal: "bg-primary", protein: MACRO_COLOR.protein.bar, carbs: MACRO_COLOR.carbs.bar, fat: MACRO_COLOR.fat.bar };

/**
 * Barra de un valor frente a su meta (marca vertical). Con `before` muestra "antes → ahora".
 * Sin meta solo muestra el valor.
 */
export function TargetBar({
  label, kind, value, target, before, unit, missing,
}: {
  label: string;
  kind: BarKey;
  value: number;
  target: number | null;
  before?: number | null;
  unit: string;
  /** El valor es un mínimo (faltan datos). */
  missing?: boolean;
}) {
  const locale = useLocale();
  const nf = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 });
  const max = Math.max(target ? target * 1.25 : 0, value, 1);
  const changed = before != null && Math.round(before) !== Math.round(value);
  return (
    <div className="grid grid-cols-[4.5rem_1fr_auto] items-center gap-2 text-xs font-medium">
      <span className="truncate text-muted-foreground">{label}</span>
      <div className="relative h-2 rounded-full bg-muted" aria-hidden>
        <span className={cn("absolute inset-y-0 left-0 rounded-full transition-[width] duration-300", BAR_COLOR[kind])} style={{ width: `${(value / max) * 100}%` }} />
        {target ? <span className="absolute -top-0.5 -bottom-0.5 w-0.5 rounded-full bg-foreground/80" style={{ left: `calc(${(target / max) * 100}% - 1px)` }} /> : null}
      </div>
      <span className="text-right tabular-nums">
        {changed && <span className="text-muted-foreground line-through decoration-1">{nf.format(before!)}</span>}
        {changed && " → "}
        <b className="font-bold">
          {missing ? "~" : ""}
          {nf.format(value)}
        </b>
        {target ? <span className="text-muted-foreground"> / {nf.format(target)}</span> : null} {unit}
      </span>
    </div>
  );
}
