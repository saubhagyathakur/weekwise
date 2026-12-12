import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { StartRequestSchema, type AgentEvent, type SearchEvidence } from "@/lib/contracts";
import {
  createCsv,
  createApprovalToken,
  createPlan,
  createVendorEmail,
  demoEvidence,
  errorMessage,
  newRunId,
  searchCompetitors,
} from "@/lib/agent";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function eventFrame(event: AgentEvent): string {
  return `data: ${JSON.stringify(event)}\n\n`;
}

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }
  const parsed = StartRequestSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Enter a goal between 8 and 1000 characters." },
      { status: 400 },
    );
  }

  const { goal, simulateFailure } = parsed.data;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      let isClosed = false;
      const send = (event: AgentEvent) => {
        if (!isClosed) controller.enqueue(encoder.encode(eventFrame(event)));
      };
      const close = () => {
        if (!isClosed) {
          isClosed = true;
          controller.close();
        }
      };

      void (async () => {
        try {
          send({ type: "phase", phase: "planning", message: "Preparing a safe execution plan." });
          const { plan, mode, warning } = await createPlan(goal);
          send({ type: "plan", plan, mode, ...(warning ? { warning } : {}) });
          send({
            type: "phase",
            phase: "executing",
            message: "Running research and preparing your report.",
          });
          if (warning) {
            sendLog(send, {
              tool: "Gemini planner",
              why: "Keep the workflow usable when the AI service is unavailable.",
              input: "User goal",
              result: warning,
              status: "warning",
            });
          }

          const evidence: SearchEvidence[] = [];
          for (const product of plan.products) {
            sendLog(send, {
              tool: "Web search (Tavily)",
              why: "Find source-linked competitor evidence for this product.",
              input: product,
              result: "Searching current web results.",
              status: "success",
            });
            try {
              const search = await searchCompetitors(product, simulateFailure);
              evidence.push(...search.results);
              sendLog(send, {
                tool: "Web search (Tavily)",
                why: "Collect verifiable source evidence without inventing prices.",
                input: product,
                result:
                  search.mode === "live"
                    ? `${search.results.length} live result(s); price is blank when no amount was explicitly found.`
                    : "Live search is not configured. Added a clearly labeled simulated row; no price was invented.",
                status: search.mode === "live" ? "success" : "warning",
              });
            } catch (error) {
              const reason = errorMessage(error);
              sendLog(send, {
                tool: "Web search (Tavily)",
                why: "Surface tool failure and switch to a clearly labeled safe fallback.",
                input: product,
                result: `${reason} Retrying with simulated evidence.`,
                status: "error",
              });
              const fallback = demoEvidence(product);
              evidence.push(...fallback);
              sendLog(send, {
                tool: "Demo search fallback",
                why: "Keep the report usable while distinguishing fallback data from live findings.",
                input: product,
                result: "Fallback succeeded. Simulated evidence is labeled; no competitor price was observed.",
                status: "warning",
              });
            }
          }

          const csv = createCsv(evidence);
          sendLog(send, {
            tool: "CSV report generator",
            why: "Create a downloadable, source-linked evidence report.",
            input: `${evidence.length} research row(s)`,
            result: `Generated competitor-prices.csv with ${evidence.length} row(s).`,
            status: "success",
          });
          const verification = [
            csv.startsWith('"product","competitor_or_result","source_url","detected_price","evidence_mode","snippet"')
              ? "CSV has the expected six-column header."
              : "CSV header validation failed.",
            `${evidence.length} evidence row(s) are included.`,
            evidence.every((item) => item.mode === "live" || item.mode === "simulated")
              ? "Every row identifies live or simulated evidence."
              : "Evidence mode validation failed.",
            "Prices are extracted only from search-result text; unavailable prices stay blank.",
          ];
          send({ type: "deliverable", filename: "competitor-prices.csv", csv, verification, rows: evidence.length });

          const runId = newRunId();
          const payload = createVendorEmail(plan.products);
          const token = createApprovalToken(runId, payload);
          send({
            type: "phase",
            phase: "awaiting_confirmation",
            message: "Research is ready. Nothing has been sent or written.",
          });
          send({ type: "approval_required", runId, token, payload, sandboxOnly: true });
        } catch (error) {
          send({
            type: "error",
            message: `The run stopped safely: ${errorMessage(error)}`,
            recoverable: true,
          });
        } finally {
          close();
        }
      })();
    },
    cancel() {
      // The workflow has no external side effects before approval.
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function sendLog(
  send: (event: AgentEvent) => void,
  log: Omit<Extract<AgentEvent, { type: "log" }>, "type" | "id" | "timestamp">,
) {
  send({
    type: "log",
    id: randomUUID(),
    timestamp: new Date().toISOString(),
    ...log,
  });
}
