import { getLocale } from "next-intl/server";
import { requireMember } from "@/lib/session";
import { addDays } from "@/lib/dates";
import { average, isPriceStore, percentChange, type PriceStore } from "@/lib/prices/pricing";
import { priceDay } from "@/lib/prices/server";
import { localName, type Unit } from "@/lib/types";
import { PriceReport, type ReportItem } from "@/components/shopping/price-report";

type Choice = { food_id: string; store: string; sku: string; food: { name_es: string; name_en: string } | null };
type Product = { name: string; image_url: string | null; store_ids: Partial<Record<string, string>>; quantity: number | null; unit: Unit | null; pack: number };

/**
 * Reporte de cómo van los precios de los productos que la familia eligió: precio de hoy, promedio,
 * mínimo y máximo del último año, variación desde el primer registro y la curva día a día.
 */
export default async function PriceReportPage() {
  const { supabase, family } = await requireMember();
  const locale = (await getLocale()) === "en" ? "en" : "es";
  const today = priceDay();
  const since = addDays(today, -365);

  const { data: choiceRows } = await supabase
    .from("shopping_choices")
    .select("food_id, store, sku, food:foods(name_es, name_en)")
    .eq("family_id", family.id);
  const choices = ((choiceRows ?? []) as unknown as Choice[]).filter((c): c is Choice & { store: PriceStore } => isPriceStore(c.store));

  const byStore = new Map<PriceStore, string[]>();
  for (const c of choices) byStore.set(c.store, [...(byStore.get(c.store) ?? []), c.sku]);

  const products = new Map<string, Product>();
  const history = new Map<string, { day: string; price: number }[]>();
  await Promise.all(
    [...byStore].map(async ([store, skus]) => {
      const [{ data: prods }, { data: rows }] = await Promise.all([
        supabase.from("store_products").select("name, image_url, store_ids, quantity, unit, pack").in(`store_ids->>${store}`, skus),
        supabase.from("store_prices").select("sku, day, price").eq("store", store).in("sku", skus).gte("day", since).order("day").limit(20_000),
      ]);
      for (const p of (prods ?? []) as Product[]) products.set(`${store}:${p.store_ids[store]}`, p);
      for (const r of (rows ?? []) as { sku: string; day: string; price: number }[]) {
        const key = `${store}:${r.sku}`;
        history.set(key, [...(history.get(key) ?? []), { day: r.day, price: Number(r.price) }]);
      }
    }),
  );

  const items: ReportItem[] = choices.flatMap((c) => {
    const key = `${c.store}:${c.sku}`;
    const product = products.get(key);
    if (!product) return [];
    const points = history.get(key) ?? [];
    const prices = points.map((p) => p.price);
    const last = points[points.length - 1];
    return [
      {
        key,
        store: c.store,
        food: c.food ? localName(c.food, locale) : "",
        name: product.name,
        image: product.image_url,
        points,
        today: last?.day === today ? last.price : null,
        last: last ?? null,
        avg: average(prices),
        min: prices.length ? Math.min(...prices) : null,
        max: prices.length ? Math.max(...prices) : null,
        change: points.length > 1 ? percentChange(points[0].price, last.price) : null,
      },
    ];
  });
  items.sort((a, b) => a.food.localeCompare(b.food, locale) || a.store.localeCompare(b.store));

  return <PriceReport items={items} today={today} />;
}
