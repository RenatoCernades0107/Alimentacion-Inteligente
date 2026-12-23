import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, todayIn } from "@/lib/dates";
import { createAdminClient } from "@/lib/supabase/server";
import type { Unit } from "@/lib/types";
import { fetchStorePrices } from "./fetch";
import { average, PRICE_STORES, type Offer, type PriceStore } from "./pricing";

/** Los precios son de tiendas peruanas: el día se cuenta en Lima. */
export const priceDay = () => todayIn("America/Lima");

/** Cuántas opciones se muestran por alimento al elegir producto. */
const MAX_OPTIONS = 80;
const CHUNK = 200;

/** Un producto del catálogo en una cadena, con su precio de hoy. */
export type StoreOption = {
  sku: string;
  name: string;
  brand: string | null;
  image: string | null;
  url: string | null;
  quantity: number | null;
  unit: Unit | null;
  pack: number;
  offer: Offer | null;
};

/** Precio promedio de un producto: en el tiempo (lo que se fue guardando) y entre cadenas hoy. */
export type PriceSummary = {
  history: { avg: number; min: number; max: number; days: number; since: string; first: number } | null;
  /** El mismo producto hoy en las otras cadenas donde se vende. */
  otherStores: { store: PriceStore; price: number }[];
  /** Promedio de hoy entre esta cadena y las otras (null si solo está en una). */
  storesAvg: number | null;
};

type ProductRow = {
  name: string;
  brand: string | null;
  image_url: string | null;
  quantity: number | null;
  unit: Unit | null;
  pack: number;
  food_id: string | null;
  store_urls: Partial<Record<string, string>>;
  store_ids: Partial<Record<string, string>>;
};
const PRODUCT_COLS = "name, brand, image_url, quantity, unit, pack, food_id, store_urls, store_ids";

const chunks = <T,>(list: T[]) => Array.from({ length: Math.ceil(list.length / CHUNK) }, (_, i) => list.slice(i * CHUNK, (i + 1) * CHUNK));

/**
 * Precios de hoy de estos productos: los ya guardados hoy y, los que falten, se consultan a la tienda
 * y se guardan (así se arma el historial con lo que la familia consulta).
 */
export async function todayPrices(store: PriceStore, skus: string[], day = priceDay()): Promise<Map<string, Offer>> {
  const admin = createAdminClient();
  const unique = [...new Set(skus.filter(Boolean))];
  const out = new Map<string, Offer>();
  for (const part of chunks(unique)) {
    const { data } = await admin.from("store_prices").select("sku, price, list_price, per_kg, kg_step").eq("store", store).eq("day", day).in("sku", part);
    for (const r of (data ?? []) as { sku: string; price: number; list_price: number | null; per_kg: boolean; kg_step: number | null }[]) {
      out.set(r.sku, { price: Number(r.price), listPrice: r.list_price === null ? null : Number(r.list_price), perKg: r.per_kg, kgStep: r.kg_step === null ? null : Number(r.kg_step) });
    }
  }

  const missing = unique.filter((s) => !out.has(s));
  if (missing.length) {
    const fetched = await fetchStorePrices(store, missing);
    const rows = [...fetched].map(([sku, o]) => ({ store, sku, day, price: o.price, list_price: o.listPrice, per_kg: o.perKg, kg_step: o.kgStep ?? null }));
    for (const part of chunks(rows)) {
      const { error } = await admin.from("store_prices").upsert(part, { onConflict: "store,sku,day", ignoreDuplicates: true });
      if (error) console.error("[prices] no se pudieron guardar", error.message);
    }
    for (const [sku, o] of fetched) out.set(sku, o);
  }
  return out;
}

/** Historial de precios (último año) de varios productos de una cadena. */
export async function priceHistory(store: PriceStore, skus: string[], day = priceDay()) {
  const out = new Map<string, NonNullable<PriceSummary["history"]>>();
  if (!skus.length) return out;
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("price_stats", { p_store: store, p_skus: skus, p_since: addDays(day, -365) });
  if (error) console.error("[prices] price_stats", error.message);
  for (const r of (data ?? []) as { sku: string; avg_price: number; min_price: number; max_price: number; days: number; first_day: string; first_price: number }[]) {
    out.set(r.sku, { avg: Number(r.avg_price), min: Number(r.min_price), max: Number(r.max_price), days: r.days, since: r.first_day, first: Number(r.first_price) });
  }
  return out;
}

function toOption(store: PriceStore, p: ProductRow, offer: Offer | null): StoreOption {
  return {
    sku: p.store_ids[store]!,
    name: p.name,
    brand: p.brand,
    image: p.image_url,
    url: p.store_urls[store] ?? null,
    quantity: p.quantity === null ? null : Number(p.quantity),
    unit: p.unit,
    pack: p.pack,
    offer,
  };
}

/** Productos de un alimento que vende esta cadena, con el precio de hoy; primero los que están a la venta. */
export async function storeOptions(supabase: SupabaseClient, store: PriceStore, foodId: string): Promise<StoreOption[]> {
  const { data, error } = await supabase
    .from("store_products")
    .select(PRODUCT_COLS)
    .eq("food_id", foodId)
    .not(`store_ids->>${store}`, "is", null)
    .order("name")
    .limit(MAX_OPTIONS);
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as ProductRow[];
  const prices = await todayPrices(store, rows.map((r) => r.store_ids[store]!));
  return rows.map((r) => toOption(store, r, prices.get(r.store_ids[store]!) ?? null));
}

export type PricedChoice = StoreOption & PriceSummary;

export type ShoppingPrices = {
  store: PriceStore;
  day: string;
  /** Producto elegido por alimento, con precio y promedios (null si aún no se elige). */
  choices: Record<string, PricedChoice | null>;
  /** Cuántos productos de cada alimento vende la cadena. */
  optionCounts: Record<string, number>;
  /** Gramos por unidad de cada alimento, para pasar "3 cebollas" a kilos. */
  gPerUnit: Record<string, number | null>;
};

/** Precios de la lista de compras en una cadena: el producto elegido para cada alimento y sus promedios. */
export async function priceShopping(supabase: SupabaseClient, familyId: string, store: PriceStore, foodIds: string[]): Promise<ShoppingPrices> {
  const day = priceDay();
  const result: ShoppingPrices = { store, day, choices: {}, optionCounts: {}, gPerUnit: {} };
  if (!foodIds.length) return result;

  const [{ data: choiceRows }, { data: counts }, { data: foods }] = await Promise.all([
    supabase.from("shopping_choices").select("food_id, sku").eq("family_id", familyId).eq("store", store).in("food_id", foodIds),
    supabase.from("store_products").select("food_id").in("food_id", foodIds).not(`store_ids->>${store}`, "is", null).limit(10_000),
    supabase.from("foods").select("id, g_per_unit").in("id", foodIds),
  ]);
  for (const r of (counts ?? []) as { food_id: string }[]) result.optionCounts[r.food_id] = (result.optionCounts[r.food_id] ?? 0) + 1;
  for (const f of (foods ?? []) as { id: string; g_per_unit: number | null }[]) result.gPerUnit[f.id] = f.g_per_unit === null ? null : Number(f.g_per_unit);

  const chosen = (choiceRows ?? []) as { food_id: string; sku: string }[];
  const products = new Map<string, ProductRow>();
  if (chosen.length) {
    const { data } = await supabase.from("store_products").select(PRODUCT_COLS).in(`store_ids->>${store}`, chosen.map((c) => c.sku));
    for (const p of (data ?? []) as ProductRow[]) products.set(p.store_ids[store]!, p);
  }
  // Lo elegido puede haber salido del catálogo al recargarlo: entonces se vuelve a elegir.
  const found = chosen.filter((c) => products.has(c.sku));

  // Precio de hoy aquí y en las otras cadenas que venden el mismo producto, e historial.
  const others = PRICE_STORES.filter((s) => s !== store);
  const [here, history, ...elsewhere] = await Promise.all([
    todayPrices(store, found.map((c) => c.sku), day),
    priceHistory(store, found.map((c) => c.sku), day),
    ...others.map((s) => todayPrices(s, found.flatMap((c) => products.get(c.sku)!.store_ids[s] ?? []), day)),
  ]);

  for (const id of foodIds) result.choices[id] = null;
  for (const c of found) {
    const p = products.get(c.sku)!;
    const offer = here.get(c.sku) ?? null;
    const otherStores = others.flatMap((s, i) => {
      const sku = p.store_ids[s];
      const o = sku ? elsewhere[i].get(sku) : undefined;
      // Solo se compara si se vende igual (por kilo o por paquete) en las dos.
      return o && (!offer || o.perKg === offer.perKg) ? [{ store: s, price: o.price }] : [];
    });
    result.choices[c.food_id] = {
      ...toOption(store, p, offer),
      history: history.get(c.sku) ?? null,
      otherStores,
      storesAvg: offer && otherStores.length ? average([offer.price, ...otherStores.map((o) => o.price)]) : null,
    };
  }
  return result;
}
