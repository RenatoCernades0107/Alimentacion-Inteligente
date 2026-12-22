import { toAmount, type Amount } from "@/lib/plan-pdf/shopping";
import type { Unit } from "@/lib/types";

/** Cadenas con precios por producto (Tambo no los publica). */
export const PRICE_STORES = ["plazavea", "wong", "tottus"] as const;
export type PriceStore = (typeof PRICE_STORES)[number];

export const isPriceStore = (s: unknown): s is PriceStore => (PRICE_STORES as readonly unknown[]).includes(s);

/** Precio de hoy de un producto en una cadena. */
export type Offer = {
  price: number;
  /** Precio sin descuento, si la tienda lo muestra tachado. */
  listPrice: number | null;
  /** El precio es por kilo y se compra lo que se necesita ("Cebolla Roja x kg"). */
  perKg: boolean;
  /** De a cuántos kilos se pide, si va por peso (null: de a 50 g). */
  kgStep?: number | null;
};

/** Lo que trae un producto: un paquete de cierta cantidad, a granel por kilo, o sin dato. */
export type Size = { kind: "pack"; amount: Amount } | { kind: "weight"; stepKg?: number | null } | { kind: "unknown" };

const SOLD_BY_KG = /\bx\s*(kg|kilo)\b|\bpor\s+kilo\b|\ba\s+granel\b/i;
const COUNT = /\b(\d+)\s*(un|und|unid|unidades)\b\.?/i;
const ONE_UNIT = /\bx\s*(un|und|unid|unidad)\b\.?/i;

export function productSize(p: { name: string; quantity: number | null; unit: Unit | null; pack: number }, offer?: Pick<Offer, "perKg" | "kgStep"> | null): Size {
  if (offer?.perKg || SOLD_BY_KG.test(p.name)) return offer?.kgStep ? { kind: "weight", stepKg: offer.kgStep } : { kind: "weight" };
  if (p.quantity && p.quantity > 0 && p.unit) return { kind: "pack", amount: toAmount(p.quantity * (p.pack || 1), p.unit) };
  const count = COUNT.exec(p.name);
  if (count && +count[1] > 0) return { kind: "pack", amount: { dim: "count", value: +count[1] } };
  if (ONE_UNIT.test(p.name)) return { kind: "pack", amount: { dim: "count", value: 1 } };
  return { kind: "unknown" };
}

/** Cuánto comprar de un producto para cubrir lo que falta, y cuánto cuesta. */
export type Purchase = {
  /** Paquetes a llevar (null si se vende por peso). */
  packs: number | null;
  /** Kilos a pedir, si se vende por peso. */
  kg: number | null;
  total: number;
  /** false si no se pudo comparar lo que falta con lo que trae el producto (se cuenta 1 paquete o 1 kg). */
  exact: boolean;
};

const EPS = 1e-6;
const money = (n: number) => Math.round(n * 100) / 100;

/** Lo que falta en la dimensión pedida, pasando unidades ↔ gramos con el peso por unidad del alimento. */
function needIn(dim: Amount["dim"], buy: Amount[], gPerUnit: number | null) {
  const same = buy.find((a) => a.dim === dim);
  if (same) return same.value;
  if (!gPerUnit) return null;
  if (dim === "mass") {
    const count = buy.find((a) => a.dim === "count");
    return count ? count.value * gPerUnit : null;
  }
  if (dim === "count") {
    const mass = buy.find((a) => a.dim === "mass");
    return mass ? mass.value / gPerUnit : null;
  }
  return null;
}

export function purchaseFor(buy: Amount[], size: Size, price: number, gPerUnit: number | null = null): Purchase {
  if (size.kind === "weight") {
    const grams = needIn("mass", buy, gPerUnit);
    // Se pide de a lo que vende la tienda (unitMultiplier en VTEX) o, si no se sabe, de a 50 g.
    const step = size.stepKg ?? 0.05;
    const kg = grams ? Math.max(1, Math.ceil(grams / 1000 / step - EPS)) * step : Math.max(1, Math.ceil(1 / step - EPS)) * step;
    return { packs: null, kg: +kg.toFixed(3), total: money(price * kg), exact: !!grams };
  }
  if (size.kind === "pack") {
    const need = needIn(size.amount.dim, buy, gPerUnit);
    const packs = need ? Math.max(1, Math.ceil(need / size.amount.value - EPS)) : 1;
    return { packs, kg: null, total: money(price * packs), exact: !!need };
  }
  return { packs: 1, kg: null, total: money(price), exact: false };
}

/** Cuánto llevar de un producto elegido y cuánto cuesta (null si hoy no tiene precio). */
export function choicePurchase(
  buy: Amount[],
  product: { name: string; quantity: number | null; unit: Unit | null; pack: number; offer: Offer | null },
  gPerUnit: number | null,
): Purchase | null {
  if (!product.offer) return null;
  return purchaseFor(buy, productSize(product, product.offer), product.offer.price, gPerUnit);
}

/** Precio por kilo, litro o unidad, para comparar productos de distinto tamaño. */
export function unitPrice(size: Size, price: number): { per: "kg" | "l" | "unit"; value: number } | null {
  if (size.kind === "weight") return { per: "kg", value: money(price) };
  if (size.kind !== "pack") return null;
  const { dim, value } = size.amount;
  if (dim === "count") return { per: "unit", value: money(price / value) };
  return { per: dim === "mass" ? "kg" : "l", value: money((price / value) * 1000) };
}

export function average(values: number[]) {
  return values.length ? money(values.reduce((a, b) => a + b, 0) / values.length) : null;
}

/** Variación en porcentaje (redondeada a un decimal); null si no hay base. */
export function percentChange(from: number | null | undefined, to: number | null | undefined) {
  if (!from || to === null || to === undefined) return null;
  return Math.round(((to - from) / from) * 1000) / 10;
}

/** "S/ 12.90" */
export const formatSoles = (n: number) => `S/ ${n.toFixed(2)}`;
