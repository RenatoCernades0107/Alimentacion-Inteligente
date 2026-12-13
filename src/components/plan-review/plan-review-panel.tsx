"use client";

import { useRef, useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { ArrowUp, CalendarDays, ChevronRight, CircleCheck, Lightbulb, LoaderCircle, RotateCcw, Sparkles, TriangleAlert } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { RichText } from "@/components/chef/rich-text";
import {
  RANGES, type MemberSummary, type PlanAskEvent, type PlanReview, type PlanReviewResponse, type PlanSummary, type ReviewRange,
} from "@/lib/plan-review";
import { cn } from "@/lib/utils";

type ErrorCode = Extract<PlanReviewResponse, { ok: false }>["error"];
type Result = { review: PlanReview | null; summary: PlanSummary };
type ChatMessage = { role: "user" | "model"; text: string; error?: boolean };

const GRADE_STYLE: Record<PlanReview["grade"], string> = {
  A: "bg-emerald-500 text-white",
  B: "bg-lime-500 text-white",
  C: "bg-amber-400 text-amber-950",
  D: "bg-orange-500 text-white",
  E: "bg-rose-600 text-white",
};

const PRIORITY_STYLE = {
  high: "bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300",
  medium: "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300",
  low: "bg-muted text-muted-foreground",
} as const;

/**
 * Estado del panel (rango, revisiones ya pedidas y conversación). Vive en el botón para que al cerrar
 * y abrir el panel no se pierda. Nada se guarda en el servidor.
 */
export function usePlanReview(date: string) {
  const [range, setRange] = useState<ReviewRange>("week");
  const [results, setResults] = useState<Record<string, Result>>({});
  const [chats, setChats] = useState<Record<string, ChatMessage[]>>({});
  const [loading, setLoading] = useState<string | null>(null);
  const [error, setError] = useState<{ key: string; code: ErrorCode } | null>(null);
  const [answering, setAnswering] = useState(false);
  const askAbort = useRef<AbortController | null>(null);

  // Una revisión por rango y día visto ("week" depende de la semana del día).
  const key = `${range}|${range === "week" ? date : ""}`;

  const analyze = async () => {
    const k = key;
    setLoading(k);
    setError(null);
    try {
      const res = await fetch("/api/plan-review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "review", range, date }),
      });
      const data = (await res.json().catch(() => ({ ok: false, error: "failed" }))) as PlanReviewResponse;
      if (!data.ok) {
        setError({ key: k, code: data.error ?? "failed" });
        return;
      }
      setResults((r) => ({ ...r, [k]: { review: data.review, summary: data.summary } }));
      setChats((c) => ({ ...c, [k]: [] }));
    } catch {
      setError({ key: k, code: "failed" });
    } finally {
      setLoading((l) => (l === k ? null : l));
    }
  };

  const ask = async (question: string) => {
    const k = key;
    const result = results[k];
    const text = question.trim().slice(0, 600);
    if (!result?.review || !text || answering) return;
    const history = [...(chats[k] ?? []).filter((m) => !m.error), { role: "user" as const, text }];
    const set = (messages: ChatMessage[]) => setChats((c) => ({ ...c, [k]: messages }));
    set([...history, { role: "model", text: "" }]);
    setAnswering(true);
    askAbort.current?.abort();
    const ctrl = new AbortController();
    askAbort.current = ctrl;
    let answer = "";
    try {
      const res = await fetch("/api/plan-review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: ctrl.signal,
        body: JSON.stringify({ kind: "ask", range, date, review: result.review, history: history.slice(-12).map((m) => ({ role: m.role, text: m.text.slice(0, 2000) })) }),
      });
      if (!res.ok || !res.body) throw new Error(`plan review ask ${res.status}`);
      for await (const ev of readEvents(res.body)) {
        if (ev.type === "text") {
          answer += ev.text;
          set([...history, { role: "model", text: answer }]);
        } else if (ev.type === "error") throw new Error("plan review ask error");
      }
      if (!answer.trim()) throw new Error("plan review ask: empty");
    } catch (e) {
      if (ctrl.signal.aborted) return;
      console.error(e);
      set([...history, { role: "model", text: answer, error: true }]);
    } finally {
      if (askAbort.current === ctrl) askAbort.current = null;
      setAnswering(false);
    }
  };

  return {
    range,
    setRange,
    result: results[key] ?? null,
    chat: chats[key] ?? [],
    loading: loading === key,
    busy: loading !== null,
    error: error?.key === key ? error.code : null,
    answering,
    analyze,
    ask,
  };
}

export type PlanReviewState = ReturnType<typeof usePlanReview>;

/** Contenido del panel "Opinión IA": rango, análisis, revisión y preguntas de seguimiento. */
export function PlanReviewPanel({ state, onNavigate }: { state: PlanReviewState; onNavigate: () => void }) {
  const t = useTranslations("planReview");
  const { range, setRange, result, loading, busy, error, analyze } = state;

  return (
    <div className="mt-4 space-y-5">
      <div>
        <p id="plan-review-range" className="mb-2 text-xs font-medium text-muted-foreground">
          {t("rangeLabel")}
        </p>
        <div role="radiogroup" aria-labelledby="plan-review-range" className="flex flex-wrap gap-2">
          {RANGES.map((r) => (
            <button
              key={r}
              type="button"
              role="radio"
              aria-checked={range === r}
              onClick={() => setRange(r)}
              className={cn(
                "h-8 rounded-full border px-3 text-sm font-medium transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                range === r ? "border-transparent bg-foreground text-background" : "border-border bg-background text-foreground hover:bg-muted",
              )}
            >
              {t(`ranges.${r}`)}
            </button>
          ))}
        </div>
      </div>

      <button
        type="button"
        onClick={analyze}
        disabled={busy}
        className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-violet-600 via-fuchsia-600 to-orange-500 font-semibold text-white shadow-md shadow-fuchsia-600/25 transition-transform outline-none focus-visible:ring-3 focus-visible:ring-fuchsia-500/50 active:scale-[0.98] disabled:opacity-60"
      >
        {loading ? <LoaderCircle className="size-5 animate-spin" aria-hidden /> : result ? <RotateCcw className="size-4" aria-hidden /> : <Sparkles className="size-5" aria-hidden />}
        {loading ? t("analyzing") : result ? t("reanalyze") : t("analyze")}
      </button>

      <div aria-live="polite" aria-busy={loading}>
        {loading ? (
          <LoadingReview />
        ) : error ? (
          <p role="alert" className="flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            {t(`errors.${error}`)}
          </p>
        ) : result && !result.review ? (
          <p className="rounded-xl bg-muted p-4 text-center text-sm text-muted-foreground">{t("empty")}</p>
        ) : result?.review ? (
          <ReviewView review={result.review} summary={result.summary} onNavigate={onNavigate} />
        ) : null}
      </div>

      {result?.review && !loading && <FollowUp state={state} />}
    </div>
  );
}

function LoadingReview() {
  const t = useTranslations("planReview");
  return (
    <div className="space-y-4">
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <span className="bg-gradient-to-r from-violet-600 via-fuchsia-600 to-orange-500 bg-clip-text font-medium text-transparent">{t("analyzing")}</span>
      </p>
      <p className="text-xs text-muted-foreground">{t("analyzingHint")}</p>
      <div className="flex items-center gap-3">
        <Skeleton className="size-14 rounded-2xl" />
        <div className="flex-1 space-y-2">
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-4 w-1/2" />
        </div>
      </div>
      <Skeleton className="h-24 w-full rounded-2xl" />
      <Skeleton className="h-32 w-full rounded-2xl" />
      <Skeleton className="h-20 w-full rounded-2xl" />
    </div>
  );
}

function ReviewView({ review, summary, onNavigate }: { review: PlanReview; summary: PlanSummary; onNavigate: () => void }) {
  const t = useTranslations("planReview");
  const ts = useTranslations("slots");
  const weekday = new Map(summary.days.map((d) => [d.date, d.weekday]));
  const members = new Map(summary.members.map((m) => [m.key, m]));
  const missing = summary.days.reduce((n, d) => n + d.missingSlots.length, 0);

  return (
    <div className="space-y-5">
      {/* Nota y veredicto */}
      <section className="flex gap-3 rounded-2xl border bg-card p-4">
        <span
          className={cn("flex size-14 shrink-0 items-center justify-center rounded-2xl text-3xl font-bold", GRADE_STYLE[review.grade])}
          role="img"
          aria-label={t("gradeLabel", { grade: review.grade })}
        >
          {review.grade}
        </span>
        <div className="min-w-0 space-y-1">
          <p className="text-sm font-semibold">{review.gradeReason || t("gradeLabel", { grade: review.grade })}</p>
          <p className="text-sm text-muted-foreground">{review.summary}</p>
          {(missing > 0 || summary.family.proposedMeals > 0) && (
            <p className="pt-1 text-xs text-muted-foreground">
              {[missing > 0 && t("missingMeals", { count: missing }), summary.family.proposedMeals > 0 && t("proposedNote", { count: summary.family.proposedMeals })]
                .filter(Boolean)
                .join(" · ")}
            </p>
          )}
        </div>
      </section>

      {(review.good.length > 0 || review.problems.length > 0) && (
        <section className="grid gap-3">
          {review.good.length > 0 && (
            <BulletCard title={t("good")} items={review.good} icon={<CircleCheck className="size-4 text-emerald-600 dark:text-emerald-400" aria-hidden />} />
          )}
          {review.problems.length > 0 && (
            <BulletCard title={t("problems")} items={review.problems} icon={<TriangleAlert className="size-4 text-amber-600 dark:text-amber-400" aria-hidden />} />
          )}
        </section>
      )}

      {/* Recomendaciones */}
      {review.recommendations.length > 0 && (
        <section>
          <h3 className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
            <Lightbulb className="size-4 text-fuchsia-600 dark:text-fuchsia-400" aria-hidden />
            {t("recommendations")}
          </h3>
          <ol className="space-y-2">
            {review.recommendations.map((r, i) => (
              <li key={i} className="rounded-2xl border bg-card p-3">
                <div className="flex items-start gap-2">
                  <span className={cn("mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold", PRIORITY_STYLE[r.priority])}>
                    <span className="sr-only">{t("priorityLabel", { level: t(`priority.${r.priority}`) })}</span>
                    <span aria-hidden>{t(`priority.${r.priority}`)}</span>
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{r.text}</p>
                    {r.why && <p className="mt-0.5 text-xs text-muted-foreground">{r.why}</p>}
                    {r.date && (
                      <Link
                        href={`/?date=${r.date}`}
                        onClick={onNavigate}
                        className="mt-1.5 inline-flex items-center gap-1 rounded-md text-xs font-medium text-fuchsia-700 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50 dark:text-fuchsia-300"
                      >
                        <CalendarDays className="size-3.5" aria-hidden />
                        {[weekday.get(r.date) ?? r.date, r.slot && isSlot(r.slot) ? ts(r.slot) : null].filter(Boolean).join(" · ")}
                        <span className="sr-only">— {t("goToDay")}</span>
                        <ChevronRight className="size-3.5" aria-hidden />
                      </Link>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ol>
        </section>
      )}

      {/* Por persona */}
      {review.members.length > 0 && (
        <section>
          <h3 className="mb-2 text-sm font-semibold">{t("people")}</h3>
          <div className="space-y-3">
            {review.members.map((m) => {
              const stats = members.get(m.key);
              return stats ? <MemberCard key={m.key} section={m} stats={stats} /> : null;
            })}
          </div>
        </section>
      )}

      {/* Día a día */}
      {review.days.length > 0 && (
        <section>
          <h3 className="mb-2 text-sm font-semibold">{t("days")}</h3>
          <ul className="space-y-2">
            {review.days.map((d) => (
              <li key={d.date} className="rounded-2xl border bg-card p-3">
                <Link
                  href={`/?date=${d.date}`}
                  onClick={onNavigate}
                  className="flex items-center justify-between gap-2 rounded-md text-sm font-semibold capitalize outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50"
                >
                  {weekday.get(d.date) ?? d.date}
                  <span className="inline-flex items-center gap-0.5 text-xs font-medium text-muted-foreground normal-case">
                    {t("goToDay")}
                    <ChevronRight className="size-3.5" aria-hidden />
                  </span>
                </Link>
                <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm text-muted-foreground">
                  {d.issues.map((x, i) => (
                    <li key={i}>{x}</li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </section>
      )}

      <p className="text-center text-xs text-muted-foreground">{review.disclaimer || t("disclaimer")}</p>
    </div>
  );
}

const SLOTS = new Set(["breakfast", "morning_snack", "lunch", "afternoon_snack", "dinner"]);
const isSlot = (s: string): s is "breakfast" | "morning_snack" | "lunch" | "afternoon_snack" | "dinner" => SLOTS.has(s);

function BulletCard({ title, items, icon }: { title: string; items: string[]; icon: ReactNode }) {
  return (
    <div className="rounded-2xl border bg-card p-3">
      <h3 className="mb-1.5 flex items-center gap-1.5 text-sm font-semibold">
        {icon}
        {title}
      </h3>
      <ul className="list-disc space-y-1 pl-5 text-sm">
        {items.map((x, i) => (
          <li key={i}>{x}</li>
        ))}
      </ul>
    </div>
  );
}

function MemberCard({ section, stats }: { section: PlanReview["members"][number]; stats: MemberSummary }) {
  const t = useTranslations("planReview");
  const tm = useTranslations("micros");
  const a = stats.avg;
  const known = stats.micros.filter((m) => m.status !== "unknown");

  return (
    <article className="rounded-2xl border bg-card p-3" aria-label={stats.name}>
      <header className="flex items-center gap-2">
        <span className="flex size-8 items-center justify-center rounded-full bg-muted text-sm font-semibold uppercase" aria-hidden>
          {stats.name.charAt(0)}
        </span>
        <h4 className="font-semibold">
          {stats.name}
          {stats.isViewer && <span className="ml-1.5 text-xs font-medium text-muted-foreground">({t("you")})</span>}
        </h4>
      </header>
      {section.verdict && <p className="mt-2 text-sm">{section.verdict}</p>}

      {stats.targets.kcal == null ? (
        <p className="mt-2 text-xs text-muted-foreground">{t("noTarget")}</p>
      ) : (
        <div className="mt-3 space-y-2">
          <p className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">{t("avgDay")}</p>
          <Meter label={t("kcal")} value={a.kcal} target={stats.targets.kcal} pct={a.kcalPct} unit="kcal" />
          <Meter label={t("protein")} value={a.protein} target={stats.targets.protein} pct={a.proteinPct} unit="g" />
          <Meter label={t("carbs")} value={a.carbs} target={stats.targets.carbs} pct={a.carbsPct} unit="g" />
          <Meter label={t("fat")} value={a.fat} target={stats.targets.fat} pct={a.fatPct} unit="g" />
          <Meter label={t("vegFruit")} value={a.vegFruitG} target={stats.targets.vegFruitG} pct={a.vegFruitPct} unit="g" atLeast />
        </div>
      )}

      {stats.targets.kcal != null && (
        <div className="mt-3">
          <p className="mb-1 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">{tm("title")}</p>
          {known.length ? (
            <ul className="flex flex-wrap gap-1.5">
              {known.map((m) => (
                <li
                  key={m.key}
                  className={cn(
                    "rounded-full px-2 py-0.5 text-[11px] font-medium",
                    m.status === "ok"
                      ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                      : "bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300",
                  )}
                >
                  {tm(`short.${m.key}`)} {m.pct}%<span className="sr-only"> — {t(`microStatus.${m.status}`)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted-foreground">{t("microsUnknown")}</p>
          )}
        </div>
      )}

      {section.risks.length > 0 && <MiniList title={t("risks")} items={section.risks} />}
      {section.tips.length > 0 && <MiniList title={t("tips")} items={section.tips} />}
    </article>
  );
}

function MiniList({ title, items }: { title: string; items: string[] }) {
  return (
    <div className="mt-3">
      <p className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">{title}</p>
      <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm">
        {items.map((x, i) => (
          <li key={i}>{x}</li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Barra de progreso frente a la meta (la meta está al ⅔ de la barra, así se ve cuándo se pasa).
 * Verde entre 90 y 110 % (o desde 90 % si `atLeast`), ámbar si falta y rosa si se pasa.
 */
function Meter({ label, value, target, pct, unit, atLeast }: { label: string; value: number | null; target: number | null; pct: number | null; unit: string; atLeast?: boolean }) {
  const t = useTranslations("planReview");
  if (pct == null || value == null || target == null) return null;
  const ok = atLeast ? pct >= 90 : pct >= 90 && pct <= 110;
  const color = ok ? "bg-emerald-500" : pct < 90 ? "bg-amber-400" : "bg-rose-500";
  const width = Math.min(pct, 150) / 1.5;
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="font-medium">{label}</span>
        <span className="text-muted-foreground tabular-nums">
          {t("ofTarget", { value: `${value} ${unit}`, target: `${target} ${unit}` })} · <span className={cn("font-semibold", !ok && "text-foreground")}>{pct}%</span>
        </span>
      </div>
      <div
        className="relative mt-1 h-2 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={150}
        aria-valuenow={Math.min(pct, 150)}
        aria-valuetext={`${pct}%`}
      >
        <span className={cn("absolute inset-y-0 left-0 rounded-full", color)} style={{ width: `${width}%` }} />
        <span className="absolute inset-y-0 w-0.5 bg-foreground/40" style={{ left: "66.6%" }} aria-hidden />
      </div>
    </div>
  );
}

function FollowUp({ state }: { state: PlanReviewState }) {
  const t = useTranslations("planReview");
  const { chat, answering, ask } = state;
  const [text, setText] = useState("");

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (!text.trim() || answering) return;
    void ask(text);
    setText("");
  };

  return (
    <section className="rounded-2xl border bg-card p-3" aria-labelledby="plan-review-chat">
      <h3 id="plan-review-chat" className="mb-2 text-sm font-semibold">
        {t("followUp.title")}
      </h3>
      {chat.length > 0 && (
        <ol className="mb-3 space-y-2" aria-live="polite">
          {chat.map((m, i) =>
            m.role === "user" ? (
              <li key={i} className="ml-8 rounded-2xl rounded-br-md bg-foreground px-3 py-2 text-sm text-background">
                {m.text}
              </li>
            ) : (
              <li key={i} className="mr-4 flex gap-2">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-violet-600 via-fuchsia-600 to-orange-500 text-white">
                  <Sparkles className="size-3.5" aria-hidden />
                  <span className="sr-only">{t("followUp.ai")}</span>
                </span>
                <div className="min-w-0 flex-1 space-y-2 text-sm">
                  {m.text ? <RichText text={m.text} className="space-y-2" /> : !m.error && <LoaderCircle className="size-4 animate-spin text-muted-foreground" aria-hidden />}
                  {m.error && <p className="text-xs text-destructive">{t("followUp.error")}</p>}
                </div>
              </li>
            ),
          )}
        </ol>
      )}
      {chat.length === 0 && (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {(["s1", "s2", "s3"] as const).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => void ask(t(`followUp.${k}`))}
              disabled={answering}
              className="rounded-full border px-2.5 py-1 text-xs font-medium outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60"
            >
              {t(`followUp.${k}`)}
            </button>
          ))}
        </div>
      )}
      <form onSubmit={submit} className="flex items-end gap-2">
        <label htmlFor="plan-review-question" className="sr-only">
          {t("followUp.title")}
        </label>
        <textarea
          id="plan-review-question"
          value={text}
          onChange={(e) => setText(e.target.value.slice(0, 600))}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) submit(e);
          }}
          rows={1}
          maxLength={600}
          placeholder={t("followUp.placeholder")}
          className="field-sizing-content max-h-32 min-h-10 flex-1 resize-none rounded-xl border border-input bg-transparent px-3 py-2 text-base outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm dark:bg-input/30"
        />
        <button
          type="submit"
          disabled={!text.trim() || answering}
          aria-label={t("followUp.send")}
          className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-violet-600 via-fuchsia-600 to-orange-500 text-white outline-none focus-visible:ring-3 focus-visible:ring-fuchsia-500/50 disabled:opacity-50"
        >
          {answering ? <LoaderCircle className="size-4 animate-spin" aria-hidden /> : <ArrowUp className="size-4" aria-hidden />}
        </button>
      </form>
    </section>
  );
}

/** Lee el NDJSON de /api/plan-review (preguntas) evento por evento. */
async function* readEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<PlanAskEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    buf += decoder.decode(value ?? new Uint8Array(), { stream: !done });
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line) yield JSON.parse(line) as PlanAskEvent;
    }
    if (done) break;
  }
  if (buf.trim()) yield JSON.parse(buf) as PlanAskEvent;
}
