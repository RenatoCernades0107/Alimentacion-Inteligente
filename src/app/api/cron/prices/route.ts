import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/server";
import { isPriceStore, PRICE_STORES, type PriceStore } from "@/lib/prices/pricing";
import { priceDay, todayPrices } from "@/lib/prices/server";

// Tottus se consulta de a un producto: con muchos elegidos puede tardar.
export const maxDuration = 300;

/**
 * Precio del día de cada producto elegido por alguna familia (Vercel Cron, ver vercel.json), para que el
 * historial siga aunque nadie abra la lista. Lo ya guardado hoy no se vuelve a consultar.
 */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const admin = createAdminClient();
  const skus = new Map<PriceStore, Set<string>>(PRICE_STORES.map((s) => [s, new Set()]));
  for (let from = 0; ; from += 1000) {
    const { data, error } = await admin.from("shopping_choices").select("store, sku").range(from, from + 999);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    for (const r of (data ?? []) as { store: string; sku: string }[]) if (isPriceStore(r.store)) skus.get(r.store)!.add(r.sku);
    if (!data || data.length < 1000) break;
  }

  const day = priceDay();
  const result = Object.fromEntries(
    await Promise.all(
      PRICE_STORES.map(async (store) => {
        const wanted = [...skus.get(store)!];
        const prices = await todayPrices(store, wanted, day);
        return [store, { tracked: wanted.length, priced: prices.size }] as const;
      }),
    ),
  );
  return NextResponse.json({ day, ...result });
}
