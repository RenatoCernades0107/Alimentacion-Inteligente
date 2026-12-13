"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Sparkles } from "lucide-react";
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { PlanReviewPanel, usePlanReview } from "@/components/plan-review/plan-review-panel";
import { cn } from "@/lib/utils";

/**
 * Botón "Opinión IA": abre un panel donde la IA revisa con honestidad el plan de comidas (de hoy, mañana,
 * la semana del día que se está viendo o los próximos 7 días) según la meta de cada integrante.
 * La llamada a la IA se hace solo al tocar "Analizar mi plan".
 */
export function PlanReviewButton({ date, className }: { date: string; className?: string }) {
  const t = useTranslations("planReview");
  const [open, setOpen] = useState(false);
  // El estado vive aquí: al cerrar y volver a abrir el panel se sigue viendo la última revisión.
  const review = usePlanReview(date);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title={t("buttonLabel")}
        aria-haspopup="dialog"
        className={cn(
          "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-gradient-to-br from-violet-600 via-fuchsia-600 to-orange-500 px-3 text-sm font-semibold text-white shadow-md shadow-fuchsia-600/25 transition-transform outline-none focus-visible:ring-3 focus-visible:ring-fuchsia-500/50 active:scale-95",
          className,
        )}
      >
        <Sparkles className="size-4" aria-hidden />
        <span>{t("button")}</span>
      </button>

      <Drawer open={open} onOpenChange={setOpen}>
        <DrawerContent>
          <div className="mx-auto w-full max-w-lg overflow-y-auto px-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))] select-text">
            <DrawerHeader className="px-0 pt-5 text-left">
              <DrawerTitle className="flex items-center gap-2 text-lg font-semibold">
                <span className="flex size-7 items-center justify-center rounded-lg bg-gradient-to-br from-violet-600 via-fuchsia-600 to-orange-500 text-white">
                  <Sparkles className="size-4" aria-hidden />
                </span>
                {t("title")}
              </DrawerTitle>
              <DrawerDescription className="text-left">{t("description")}</DrawerDescription>
            </DrawerHeader>
            <PlanReviewPanel state={review} onNavigate={() => setOpen(false)} />
          </div>
        </DrawerContent>
      </Drawer>
    </>
  );
}
