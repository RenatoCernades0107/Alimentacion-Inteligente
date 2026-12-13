import { getLocale } from "next-intl/server";
import { z } from "zod";
import { getSession } from "@/lib/session";
import { hasAi } from "@/lib/ai";
import { isValidDate } from "@/lib/dates";
import { RANGES, ReviewSchema, type PlanAskEvent, type PlanReviewResponse } from "@/lib/plan-review";
import { allowAsk, allowReview, askPlanReview, loadPlanSummary, streamFollowUp } from "@/lib/plan-review-server";

/** Una revisión es una llamada grande al modelo: se le da margen. */
export const maxDuration = 60;

const Input = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("review"), range: z.enum(RANGES), date: z.string().refine(isValidDate) }),
  z.object({
    kind: z.literal("ask"),
    range: z.enum(RANGES),
    date: z.string().refine(isValidDate),
    /** La revisión que se está mostrando (se vuelve a validar; el resumen se recalcula aquí). */
    review: ReviewSchema,
    history: z
      .array(z.object({ role: z.enum(["user", "model"]), text: z.string().min(1).max(2000) }))
      .min(1)
      .max(12)
      .refine((h) => h[h.length - 1].role === "user" && h[h.length - 1].text.length <= 600),
  }),
]);

const fail = (error: Extract<PlanReviewResponse, { ok: false }>["error"], status: number) =>
  Response.json({ ok: false, error } satisfies PlanReviewResponse, { status, headers: { "Cache-Control": "no-store" } });

/**
 * "¿Qué opina la IA de mi plan?".
 * - `{ kind: "review", range, date }` → JSON `PlanReviewResponse` (sin comidas en el rango no se llama a la IA).
 * - `{ kind: "ask", range, date, review, history }` → NDJSON con `PlanAskEvent` (respuesta en vivo).
 * Nada se guarda: la conversación vive en el cliente.
 */
export async function POST(request: Request) {
  const session = await getSession();
  if (!session?.family || !session.profile.role) return fail("unauthorized", 401);
  let input: z.infer<typeof Input>;
  try {
    input = Input.parse(await request.json());
  } catch {
    return fail("invalid", 400);
  }
  if (!hasAi()) return fail("no_ai", 503);
  if (!(input.kind === "review" ? allowReview : allowAsk)(session.user.id)) return fail("rate_limited", 429);

  const locale = (await getLocale()) === "en" ? "en" : "es";
  const member = { supabase: session.supabase, user: session.user, profile: session.profile, family: session.family };

  if (input.kind === "review") {
    try {
      const summary = await loadPlanSummary(member, input.range, input.date, locale);
      // Sin comidas no hay nada que opinar: se ahorra la llamada.
      const review = summary.family.countedMeals > 0 ? await askPlanReview(summary, locale) : null;
      return Response.json({ ok: true, review, summary } satisfies PlanReviewResponse, { headers: { "Cache-Control": "no-store" } });
    } catch (e) {
      console.error("plan review", e);
      return fail("failed", 502);
    }
  }

  const { review, history, range, date } = input;
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      const send = (e: PlanAskEvent) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(e)}\n`));
        } catch {
          open = false; // quien pidió se fue
        }
      };
      try {
        const summary = await loadPlanSummary(member, range, date, locale);
        await streamFollowUp({ summary, review, history, locale }, (text) => send({ type: "text", text }));
        send({ type: "done" });
      } catch (e) {
        console.error("plan review ask", e);
        send({ type: "error" });
      }
      if (open) controller.close();
    },
  });
  return new Response(stream, {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no" },
  });
}
