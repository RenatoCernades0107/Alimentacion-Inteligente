"use client";

import Link from "next/link";
import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Bell, BellRing, ChevronRight, Clock, Scale, TriangleAlert, type LucideIcon } from "lucide-react";
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { FoodImage } from "@/components/food-image";
import { ExpiryBadge } from "@/components/inventory/expiry-badge";
import { HomeMeals } from "@/components/meals/home-meals";
import { itemName, type InventoryItem, type Meal, type MealSlot } from "@/lib/types";
import { cn } from "@/lib/utils";

type Panel = "menu" | "proposals" | "pending" | "expiring";

/**
 * Avisos del inicio detrás de una campana en el encabezado del calendario (propuestas de los hijos,
 * comidas sin marcar, alimentos por vencer, datos por completar): el número indica cuántos hay. Si hay
 * uno solo se abre directo su lista; si hay varios, primero se elige cuál en una hoja inferior.
 */
export function HomeAlerts({
  today, isParent, slots, mealsPerDay, myKcal, needsBody, proposals, pending, expiring,
}: {
  today: string;
  isParent: boolean;
  slots: MealSlot[];
  mealsPerDay: number;
  myKcal: number | null;
  needsBody: boolean;
  proposals: Meal[];
  pending: Meal[];
  expiring: InventoryItem[];
}) {
  const t = useTranslations("home");
  const ta = useTranslations("agenda");
  const tw = useTranslations("weight");
  const locale = useLocale();
  const [open, setOpen] = useState<Panel | null>(null);
  const soon = expiring.filter((i) => i.expires_on && i.expires_on <= today).length;

  const pills: { key: Panel; icon: LucideIcon; label: string; tone: string; show: boolean }[] = [
    { key: "proposals", icon: BellRing, label: t("proposalsPill", { count: proposals.length }), tone: "bg-amber-100 text-amber-900 ring-amber-200", show: proposals.length > 0 },
    { key: "pending", icon: Clock, label: t("pendingPill", { count: pending.length }), tone: "bg-sky-100 text-sky-900 ring-sky-200", show: pending.length > 0 },
    {
      key: "expiring",
      icon: TriangleAlert,
      label: t("expiringPill", { count: expiring.length }),
      tone: soon > 0 ? "bg-red-100 text-red-800 ring-red-200" : "bg-orange-50 text-orange-900 ring-orange-200",
      show: expiring.length > 0,
    },
  ];
  const visible = pills.filter((p) => p.show);

  const count = visible.length + (needsBody ? 1 : 0);
  const urgent = proposals.length > 0 || soon > 0;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(visible.length === 1 && !needsBody ? visible[0].key : "menu")}
        aria-label={`${ta("alerts")}: ${ta("alertsCount", { count })}`}
        className="relative flex size-9 shrink-0 items-center justify-center rounded-full text-foreground/80 transition-colors hover:bg-muted active:bg-muted"
      >
        {count > 0 ? <BellRing className="size-5" /> : <Bell className="size-5" />}
        {count > 0 && (
          <span
            aria-hidden
            className={cn(
              "absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold text-white ring-2 ring-background",
              urgent ? "bg-red-500" : "bg-amber-500",
            )}
          >
            {count}
          </span>
        )}
      </button>

      <Drawer open={open !== null} onOpenChange={(o) => !o && setOpen(null)}>
        <DrawerContent>
          <div className="mx-auto w-full max-w-lg overflow-y-auto px-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
            {open === "menu" && (
              <>
                <DrawerHeader className="px-0">
                  <DrawerTitle>{ta("alerts")}</DrawerTitle>
                  {count === 0 && <DrawerDescription>{ta("alertsEmpty")}</DrawerDescription>}
                </DrawerHeader>
                {count > 0 && (
                  <ul className="space-y-2">
                    {visible.map(({ key, icon: Icon, label, tone }) => (
                      <li key={key}>
                        <button
                          type="button"
                          onClick={() => setOpen(key)}
                          className={cn("flex w-full items-center gap-3 rounded-2xl px-4 py-3 text-left font-medium ring-1 transition-transform active:scale-[0.98]", tone)}
                        >
                          <Icon className="size-5 shrink-0" />
                          <span className="min-w-0 flex-1">{label}</span>
                          <ChevronRight className="size-4 shrink-0 opacity-60" />
                        </button>
                      </li>
                    ))}
                    {needsBody && (
                      <li>
                        <Link
                          href="/weight"
                          onClick={() => setOpen(null)}
                          className="flex w-full items-center gap-3 rounded-2xl bg-primary/10 px-4 py-3 font-medium text-primary ring-1 ring-primary/20"
                        >
                          <Scale className="size-5 shrink-0" />
                          <span className="min-w-0 flex-1">{tw("cardAction")}</span>
                          <ChevronRight className="size-4 shrink-0 opacity-60" />
                        </Link>
                      </li>
                    )}
                  </ul>
                )}
              </>
            )}
            {open === "proposals" && (
              <>
                <DrawerHeader className="px-0">
                  <DrawerTitle>{t("proposals")}</DrawerTitle>
                </DrawerHeader>
                <HomeMeals meals={proposals} today={today} isParent={isParent} slots={slots} showDate mealsPerDay={mealsPerDay} myKcal={myKcal} />
              </>
            )}
            {open === "pending" && (
              <>
                <DrawerHeader className="px-0">
                  <DrawerTitle>{t("pendingCompletion")}</DrawerTitle>
                  <DrawerDescription>{t("pendingCompletionHint")}</DrawerDescription>
                </DrawerHeader>
                <HomeMeals meals={pending} today={today} isParent={isParent} slots={slots} showDate mealsPerDay={mealsPerDay} myKcal={myKcal} />
              </>
            )}
            {open === "expiring" && (
              <>
                <DrawerHeader className="px-0">
                  <DrawerTitle>{t("expiring")}</DrawerTitle>
                  <DrawerDescription>{t("expiringHint")}</DrawerDescription>
                </DrawerHeader>
                <ul className="divide-y rounded-2xl border bg-card">
                  {expiring.map((item) => (
                    <li key={item.id} className="flex items-center gap-3 p-3">
                      <FoodImage src={item.image_url ?? item.food?.image_url} emoji={item.food?.emoji ?? "📦"} alt={itemName(item, locale)} className="size-10" />
                      <span className="min-w-0 flex-1 truncate font-medium">{itemName(item, locale)}</span>
                      <ExpiryBadge expiresOn={item.expires_on} estimated={item.expiry_estimated} today={today} />
                    </li>
                  ))}
                </ul>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <Link href="/inventory" className="flex items-center justify-center gap-1 rounded-xl border p-3 text-sm font-medium" onClick={() => setOpen(null)}>
                    {t("seeInventory")} <ChevronRight className="size-4" />
                  </Link>
                  <Link href="/chef?use=expiring" className="flex items-center justify-center gap-1 rounded-xl bg-primary p-3 text-sm font-medium text-primary-foreground" onClick={() => setOpen(null)}>
                    ✨ {t("cookWithChef")}
                  </Link>
                </div>
              </>
            )}
          </div>
        </DrawerContent>
      </Drawer>
    </>
  );
}
