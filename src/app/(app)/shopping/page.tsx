import { getLocale } from "next-intl/server";
import { requireMember } from "@/lib/session";
import { addDays, startOfWeek, todayIn } from "@/lib/dates";
import { loadPlanData } from "@/lib/plan-pdf/load";
import { parsePlanDates } from "@/lib/plan-pdf/shared";
import { isPriceStore } from "@/lib/prices/pricing";
import { priceShopping } from "@/lib/prices/server";
import { ShoppingView } from "@/components/shopping/shopping-view";

// Consultar precios a las tiendas (sobre todo Tottus, de a uno) puede tardar unos segundos.
export const maxDuration = 60;

/**
 * Lista de compras de los días elegidos (`?dates=`), y con `?store=` los productos elegidos en esa cadena
 * con el precio de hoy, el promedio guardado y el de las otras cadenas.
 */
export default async function ShoppingPage({ searchParams }: PageProps<"/shopping">) {
  const { dates: datesParam, store: storeParam } = await searchParams;
  const { supabase, family } = await requireMember();
  const locale = (await getLocale()) === "en" ? "en" : "es";

  const today = todayIn(family.timezone);
  const weekStart = startOfWeek(today);
  const dates =
    parsePlanDates(typeof datesParam === "string" ? datesParam : null, today) ?? Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const store = isPriceStore(storeParam) ? storeParam : null;

  const data = await loadPlanData({ supabase, family, locale, dates, plan: false, shopping: true, origin: "" });
  const shopping = data.shopping!;
  const toBuy = shopping.entries.filter((e) => e.status === "buy").map((e) => e.foodId);
  const prices = store ? await priceShopping(supabase, family.id, store, toBuy) : null;

  return <ShoppingView today={today} dates={dates} store={store} shopping={shopping} prices={prices} />;
}
