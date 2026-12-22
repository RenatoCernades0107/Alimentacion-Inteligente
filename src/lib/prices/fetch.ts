import "server-only";
import type { Offer, PriceStore } from "./pricing";

/**
 * Precios de hoy en las tiendas, por id del producto en cada cadena (store_products.store_ids).
 * - Plaza Vea y Wong (VTEX): API pública del catálogo, hasta 50 productos por consulta.
 * - Tottus: API de la ficha del producto, uno por consulta.
 * Devuelve solo los que están a la venta; los que no responden o no tienen stock quedan fuera.
 */
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Safari/537.36";
const VTEX_HOSTS = { plazavea: "www.plazavea.com.pe", wong: "www.wong.pe" } as const;
const VTEX_BATCH = 50;
const TOTTUS_CONCURRENCY = 8;
const TIMEOUT_MS = 12_000;

async function getJSON(url: string): Promise<unknown> {
  try {
    const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" }, signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

const positive = (n: unknown) => (typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null);

type VtexProduct = {
  productId?: string;
  items?: { measurementUnit?: string; unitMultiplier?: number; sellers?: { commertialOffer?: { Price?: number; ListPrice?: number; IsAvailable?: boolean } }[] }[];
};

async function vtexPrices(store: "plazavea" | "wong", ids: string[]) {
  const out = new Map<string, Offer>();
  const batches = [];
  for (let i = 0; i < ids.length; i += VTEX_BATCH) batches.push(ids.slice(i, i + VTEX_BATCH));
  await Promise.all(
    batches.map(async (batch) => {
      const fq = batch.map((id) => `fq=productId:${encodeURIComponent(id)}`).join("&");
      const data = await getJSON(`https://${VTEX_HOSTS[store]}/api/catalog_system/pub/products/search?${fq}&_from=0&_to=${batch.length - 1}`);
      if (!Array.isArray(data)) return;
      for (const p of data as VtexProduct[]) {
        const item = p.items?.[0];
        const offer = item?.sellers?.[0]?.commertialOffer;
        const price = positive(offer?.Price);
        if (!p.productId || !price || offer?.IsAvailable === false) continue;
        const list = positive(offer?.ListPrice);
        const perKg = item?.measurementUnit === "kg";
        const step = perKg ? positive(item?.unitMultiplier) : null;
        out.set(String(p.productId), { price, listPrice: list && list > price ? list : null, perKg, kgStep: step && step < 5 ? step : null });
      }
    }),
  );
  return out;
}

type TottusPrice = { type?: string; crossed?: boolean; price?: string[] };
type TottusProduct = { data?: { name?: string; variants?: { isPurchaseable?: boolean; prices?: TottusPrice[] }[] } };

const parseSoles = (s: string | undefined) => positive(Number((s ?? "").replace(/,/g, "")));

/** Precio de Tottus: el más bajo de los no tachados (sin contar el de la tarjeta CMR); el tachado es el normal. */
export function tottusOffer(prices: TottusPrice[], name = ""): Offer | null {
  const current = prices.filter((p) => !p.crossed && p.type !== "cmrPrice").map((p) => parseSoles(p.price?.[0])).filter((n): n is number => !!n);
  if (!current.length) return null;
  const price = Math.min(...current);
  const crossed = prices.filter((p) => p.crossed).map((p) => parseSoles(p.price?.[0])).filter((n): n is number => !!n);
  const list = crossed.length ? Math.max(...crossed) : null;
  return { price, listPrice: list && list > price ? list : null, perKg: /\bx\s*kg\b/i.test(name) };
}

async function tottusPrices(ids: string[]) {
  const out = new Map<string, Offer>();
  const queue = [...ids];
  async function worker() {
    for (let id = queue.shift(); id; id = queue.shift()) {
      const data = (await getJSON(`https://www.tottus.com.pe/s/browse/v1/product/pe?productId=${encodeURIComponent(id)}`)) as TottusProduct | null;
      const variant = data?.data?.variants?.[0];
      if (!variant || variant.isPurchaseable === false) continue;
      const offer = tottusOffer(variant.prices ?? [], data?.data?.name);
      if (offer) out.set(id, offer);
    }
  }
  await Promise.all(Array.from({ length: Math.min(TOTTUS_CONCURRENCY, ids.length) }, worker));
  return out;
}

export async function fetchStorePrices(store: PriceStore, ids: string[]): Promise<Map<string, Offer>> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return new Map();
  return store === "tottus" ? tottusPrices(unique) : vtexPrices(store, unique);
}
