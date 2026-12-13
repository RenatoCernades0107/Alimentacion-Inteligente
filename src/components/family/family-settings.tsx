"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/native-select";
import { setLocale, signOut, updateFamilySettings } from "@/app/actions/family";
import { slotsFor } from "@/lib/meals";
import { normalizeTime } from "@/lib/meal-times";
import type { MealSlot } from "@/lib/types";

export function FamilySettings({
  isParent, mealsPerDay, locale, slotTimes,
}: {
  isParent: boolean;
  familyName: string;
  mealsPerDay: number;
  locale: "es" | "en";
  /** Hora por defecto de cada franja (ya completada con las por defecto). */
  slotTimes: Record<MealSlot, string>;
}) {
  const t = useTranslations("family");
  const to = useTranslations("onboarding");
  const ts = useTranslations("slots");
  const tc = useTranslations("common");
  const [pending, start] = useTransition();
  const [times, setTimes] = useState(slotTimes);
  const slots = slotsFor(mealsPerDay);
  const timesChanged = slots.some((s) => times[s] !== slotTimes[s]);
  const timesValid = slots.every((s) => normalizeTime(times[s]));

  const run = (fn: () => Promise<unknown>) =>
    start(async () => {
      try {
        await fn();
        toast.success(tc("saved"));
      } catch {
        toast.error(tc("error"));
      }
    });

  return (
    <div className="space-y-4 rounded-2xl border bg-card p-4">
      {isParent && (
        <div className="space-y-2">
          <Label htmlFor="meals">{t("mealsPerDay")}</Label>
          <NativeSelect
            id="meals"
            defaultValue={String(mealsPerDay)}
            disabled={pending}
            onChange={(e) => run(() => updateFamilySettings({ meals_per_day: Number(e.target.value) }))}
          >
            {[3, 4, 5].map((n) => <option key={n} value={n}>{to("mealsOption", { count: n })}</option>)}
          </NativeSelect>
        </div>
      )}
      {isParent && (
        <fieldset className="space-y-2">
          <legend className="text-sm leading-none font-medium">{t("slotTimes")}</legend>
          <p className="text-xs text-muted-foreground">{t("slotTimesHint")}</p>
          <div className="grid grid-cols-2 gap-2">
            {slots.map((slot) => (
              <label key={slot} className="flex flex-col gap-1 text-xs text-muted-foreground">
                {ts(slot)}
                <Input
                  type="time"
                  step={300}
                  required
                  value={times[slot]}
                  disabled={pending}
                  onChange={(e) => setTimes((prev) => ({ ...prev, [slot]: e.target.value }))}
                  className="h-10 text-foreground"
                />
              </label>
            ))}
          </div>
          {timesChanged && (
            <Button
              className="h-10 w-full"
              disabled={pending || !timesValid}
              onClick={() => run(() => updateFamilySettings({ slot_times: Object.fromEntries(slots.map((s) => [s, times[s]])) }))}
            >
              {t("saveTimes")}
            </Button>
          )}
        </fieldset>
      )}
      <div className="space-y-2">
        <Label htmlFor="lang">{t("language")}</Label>
        <NativeSelect id="lang" defaultValue={locale} disabled={pending} onChange={(e) => run(() => setLocale(e.target.value as "es" | "en"))}>
          <option value="es">Español</option>
          <option value="en">English</option>
        </NativeSelect>
      </div>
      <Button variant="outline" className="h-10 w-full" onClick={() => start(() => signOut())} disabled={pending}>
        <LogOut /> {t("signOut")}
      </Button>
    </div>
  );
}
