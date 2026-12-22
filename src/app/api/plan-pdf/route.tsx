import type { NextRequest } from "next/server";
import { renderToBuffer } from "@react-pdf/renderer";
import { createTranslator } from "next-intl";
import { getSession } from "@/lib/session";
import { todayIn } from "@/lib/dates";
import { PlanDocument, type Translate } from "@/lib/plan-pdf/document";
import { loadPlanData } from "@/lib/plan-pdf/load";
import { parsePlanDates, planFileName } from "@/lib/plan-pdf/shared";
import type { PlanData, PlanPrices, PlanShopping } from "@/lib/plan-pdf/types";
import { choicePurchase, formatSoles, isPriceStore } from "@/lib/prices/pricing";
import { priceShopping, type ShoppingPrices } from "@/lib/prices/server";
import { STORES } from "@/lib/stores";
import es from "../../../../messages/es.json";
import en from "../../../../messages/en.json";

// Con fotos, un mes de comidas puede tardar varios segundos en armarse.
export const maxDuration = 60;

const fail = (error: string, status: number) => Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });

const translator = (locale: "es" | "en") => createTranslator({ locale, messages: locale === "en" ? en : es }) as unknown as Translate;

function renderPdf(data: PlanData) {
  return renderToBuffer(<PlanDocument data={data} t={translator(data.locale)} />);
}

/** Producto elegido, cantidad y precio de cada alimento por comprar, con los textos del PDF. */
function toPlanPrices(shopping: PlanShopping, prices: ShoppingPrices, t: Translate, locale: "es" | "en"): PlanPrices {
  const day = (d: string) => new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
  const rows: PlanPrices["rows"] = {};
  let total = 0;
  let unchosen = 0;
  for (const e of shopping.entries.filter((x) => x.status === "buy")) {
    const choice = prices.choices[e.foodId];
    if (!choice) {
      rows[e.foodId] = null;
      unchosen++;
      continue;
    }
    const purchase = choicePurchase(e.buy, choice, prices.gPerUnit[e.foodId] ?? null);
    if (purchase) total += purchase.total;
    const averages = [
      choice.history && choice.history.days > 1 && t("shopping.historyAvg", { price: formatSoles(choice.history.avg), since: day(choice.history.since) }),
      choice.storesAvg !== null && t("shopping.storesAvg", { price: formatSoles(choice.storesAvg), count: choice.otherStores.length + 1 }),
    ].filter(Boolean);
    rows[e.foodId] = {
      product: choice.name,
      detail: purchase
        ? purchase.kg !== null
          ? t("shopping.byWeight", { kg: purchase.kg, price: formatSoles(choice.offer!.price) })
          : t("shopping.packs", { count: purchase.packs!, price: formatSoles(choice.offer!.price) })
        : t("shopping.noPriceToday"),
      total: purchase?.total ?? null,
      averages: averages.length ? averages.join(" · ") : null,
    };
  }
  return { storeName: STORES[prices.store].name, day: day(prices.day), total: Math.round(total * 100) / 100, unchosen, rows };
}

/**
 * PDF con la lista de compras y el plan de comidas (con foto, ingredientes y preparación) de los días elegidos.
 * GET /api/plan-pdf?dates=2026-09-29,2026-09-30&shopping=1&plan=1[&store=plazavea]
 * Con `store`, la lista lleva el producto elegido en esa cadena, el precio de hoy y el total.
 * Cualquier miembro de la familia puede descargarlo: solo lee, y RLS limita lo que ve a su familia.
 */
export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session?.family || !session.profile.role) return fail("unauthorized", 401);
  const { supabase, family, profile } = session;

  const params = request.nextUrl.searchParams;
  const dates = parsePlanDates(params.get("dates"), todayIn(family.timezone));
  const plan = params.get("plan") !== "0";
  const shopping = params.get("shopping") !== "0";
  const store = params.get("store");
  if (!dates || (!plan && !shopping)) return fail("invalid", 400);

  const locale = profile.locale === "en" ? "en" : "es";
  try {
    const data = await loadPlanData({ supabase, family, locale, dates, plan, shopping, origin: request.nextUrl.origin });
    if (!data.meals.length) return fail("no_meals", 422);
    if (data.shopping && isPriceStore(store)) {
      const toBuy = data.shopping.entries.filter((e) => e.status === "buy").map((e) => e.foodId);
      data.shopping.prices = toPlanPrices(data.shopping, await priceShopping(supabase, family.id, store, toBuy), translator(locale), locale);
    }

    const pdf = await renderPdf(data);
    return new Response(new Uint8Array(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${planFileName(locale, dates, { plan, shopping })}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    console.error("[plan-pdf]", error);
    return fail("server", 500);
  }
}
