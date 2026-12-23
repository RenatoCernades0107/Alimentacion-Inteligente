import Link from "next/link";
import { cookies } from "next/headers";
import { getTranslations } from "next-intl/server";
import { ShoppingCart } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { requireMember } from "@/lib/session";
import { materializeSeries } from "@/lib/calendar";
import { isActiveRecipe } from "@/lib/recipe-catalog";
import { addDays, isValidDate, startOfWeek, todayIn } from "@/lib/dates";
import { DEFAULT_VIEW, parseView, VIEW_COOKIE, viewRange } from "@/lib/agenda-layout";
import { slotTimes } from "@/lib/meal-times";
import { slotsFor } from "@/lib/meals";
import { loadMyTarget } from "@/lib/my-target";
import { MemberAvatar } from "@/components/family/member-avatar";
import { PushCard } from "@/components/family/push-card";
import { AgendaView } from "@/components/agenda/agenda-view";
import { DownloadPlan } from "@/components/meals/download-plan";
import { HomeAlerts } from "@/components/home/home-alerts";
import { PlanReviewButton } from "@/components/plan-review/plan-review-button";
import type { InventoryItem, Meal } from "@/lib/types";
import type { RecipeOption } from "@/components/meals/meal-drawer";

/**
 * Inicio: el calendario tipo agenda (Día / 3 días / Semana / Mes). Los avisos (propuestas, pendientes,
 * por vencer) quedan detrás de la campana del encabezado. `?view=` elige la vista; si no viene, la última
 * usada (cookie) o 3 días.
 */
// Las server actions de esta página llaman a la IA (recomendar ingredientes): hasta 60 s.
export const maxDuration = 60;

export default async function HomePage({ searchParams }: PageProps<"/">) {
  const { date: dateParam, view: viewParam } = await searchParams;
  const { supabase, family, profile, isParent, user } = await requireMember();
  const t = await getTranslations("home");

  const today = todayIn(family.timezone);
  const date = isValidDate(dateParam) ? dateParam : today;
  const view = parseView(viewParam) ?? parseView((await cookies()).get(VIEW_COOKIE)?.value) ?? DEFAULT_VIEW;
  const { start, end } = viewRange(view, date);
  const weekStart = startOfWeek(date);

  await materializeSeries(family.id, end > addDays(today, 14) ? end : addDays(today, 14));

  const mealSelect = "*, recipe:recipes(id, slug, name_es, name_en, emoji, image_url, servings, kcal_per_serving, kcal_complete), series:meal_series(recurrence), proposer:profiles!meals_proposed_by_fkey(full_name)";
  const [{ data: meals }, { data: recipes }, { data: nearby }, { data: proposals }, { data: pending }, { data: expiring }, myTarget] = await Promise.all([
    supabase.from("meals").select(mealSelect).eq("family_id", family.id).gte("date", start).lte("date", end).neq("status", "cancelled").order("created_at"),
    supabase.from("recipes").select("id, slug, name_es, name_en, emoji, image_url, meal_types, country, family_id").order("name_es"),
    // Días con comidas alrededor de lo que se ve, para marcarlos en el selector de fecha.
    supabase.from("meals").select("date").eq("family_id", family.id).gte("date", addDays(start, -42)).lte("date", addDays(end, 42)).neq("status", "cancelled"),
    isParent
      ? supabase.from("meals").select(mealSelect).eq("family_id", family.id).eq("status", "proposed").gte("date", today).order("date")
      : Promise.resolve({ data: [] }),
    isParent
      ? supabase.from("meals").select(mealSelect).eq("family_id", family.id).eq("status", "planned").lt("date", today).gte("date", addDays(today, -7)).order("date")
      : Promise.resolve({ data: [] }),
    supabase.from("inventory_items").select("*, food:foods(*)").eq("family_id", family.id).not("expires_on", "is", null).lte("expires_on", addDays(today, 7)).order("expires_on"),
    // Solo los datos propios (RLS): la barra de progreso muestra la meta de quien mira.
    loadMyTarget(supabase, user.id, family.timezone),
  ]);

  const mealDates = [...new Set((nearby ?? []).map((m) => m.date as string))];
  const slots = slotsFor(family.meals_per_day);

  return (
    // Alto de la pantalla menos la barra inferior: la rejilla horaria se desplaza por dentro.
    <div className="flex h-[calc(100dvh-5rem-env(safe-area-inset-bottom)-env(safe-area-inset-top))] min-h-[32rem] flex-col">
      <AgendaView
        view={view}
        date={date}
        today={today}
        timeZone={family.timezone}
        meals={(meals ?? []) as Meal[]}
        mealDates={mealDates}
        recipes={(recipes ?? []).filter(isActiveRecipe) as RecipeOption[]}
        slots={slots}
        slotTimes={slotTimes(family.slot_times)}
        isParent={isParent}
        mealsPerDay={family.meals_per_day}
        myKcal={myTarget.state === "ok" ? myTarget.kcal : null}
        leading={
          <Link href="/weight" aria-label={t("profile")} className="shrink-0 rounded-full">
            <MemberAvatar member={profile} className="size-9" />
          </Link>
        }
        actions={
          <>
            {/* En la cabecera solo el icono: el texto queda para lectores de pantalla. */}
            <PlanReviewButton date={date} className="w-9 justify-center px-0 [&>span]:sr-only" />
            <HomeAlerts
              today={today}
              isParent={isParent}
              slots={slots}
              mealsPerDay={family.meals_per_day}
              myKcal={myTarget.kcal}
              needsBody={isParent && myTarget.state === "incomplete"}
              proposals={(proposals ?? []) as Meal[]}
              pending={(pending ?? []) as Meal[]}
              expiring={(expiring ?? []) as InventoryItem[]}
            />
            <Link
              href={`/shopping?dates=${Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)).join(",")}`}
              aria-label={t("shopping")}
              className={buttonVariants({ variant: "outline", size: "icon", className: "size-9 shrink-0 rounded-full" })}
            >
              <ShoppingCart />
            </Link>
            <DownloadPlan today={today} date={date} weekStart={weekStart} mealDates={mealDates} />
          </>
        }
        banner={<PushCard compact />}
      />
    </div>
  );
}
