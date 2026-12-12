import { generateObject } from "ai";
import { google } from "@ai-sdk/google";
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import {
  AgentPlanSchema,
  type AgentPlan,
  type SearchEvidence,
  type VendorEmailPayload,
} from "@/lib/contracts";

type SearchResponse = {
  results: SearchEvidence[];
  mode: "live" | "simulated";
};

export type SignedApproval = {
  payload: VendorEmailPayload;
  runId: string;
  expiresAt: number;
};

declare global {
  var localApprovalSecret: string | undefined;
}

const ApprovalTokenSchema = z.object({
  runId: z.string().uuid(),
  expiresAt: z.number().int().positive(),
  payload: z.object({
    to: z.string().email(),
    subject: z.string().min(1).max(200),
    body: z.string().min(1).max(5000),
  }),
});

export function extractFallbackProducts(goal: string): string[] {
  const match = goal.match(/\b(?:for|on|about|of)\s+(.+?)(?:[.!?]|$)/i);
  const candidate = (match?.[1] ?? goal).replace(
    /,\s*(?:then\s+)?(?:prepare|draft|email|send|update|create)\b.*$/i,
    "",
  );
  const products = candidate
    .replace(/\b(and|then|please|this week|competitor prices?)\b/gi, ",")
    .split(/[,;\n]|\s+\+\s+/)
    .map((item) => item.trim().replace(/^["']|["']$/g, ""))
    .filter((item) => item.length > 1)
    .slice(0, 8);

  return products.length ? products : [goal.trim().slice(0, 100)];
}

export async function createPlan(
  goal: string,
): Promise<{ plan: AgentPlan; mode: "gemini" | "fallback"; warning?: string }> {
  if (!process.env.GOOGLE_GENERATIVE_AI_API_KEY) {
    return {
      plan: fallbackPlan(extractFallbackProducts(goal)),
      mode: "fallback",
      warning: "Gemini is not configured; using a transparent, deterministic demo plan.",
    };
  }

  try {
    const result = await generateObject({
      model: google("gemini-2.5-flash"),
      schema: AgentPlanSchema,
      prompt: [
        "Create a short, safe weekly competitor-price research plan for a local electronics shop owner.",
        "Extract up to 8 concrete product names mentioned in the user's goal.",
        "If the user provides no product names, use one concise product/category phrase from the goal.",
        "Return 3 to 6 numbered-action descriptions. Include web research and CSV preparation.",
        "Do not claim to update live systems or send messages; the final email action is mock-only and requires approval.",
        `User goal: ${goal}`,
      ].join("\n"),
    });
    const plan = AgentPlanSchema.parse(result.object);
    return {
      plan: {
        products: Array.from(new Set(plan.products.map((item) => item.trim()))).slice(0, 8),
        steps: plan.steps,
      },
      mode: "gemini",
    };
  } catch (error) {
    return {
      plan: fallbackPlan(extractFallbackProducts(goal)),
      mode: "fallback",
      warning: `Gemini planning failed; continuing with a deterministic plan. ${errorMessage(error)}`,
    };
  }
}

function fallbackPlan(products: string[]): AgentPlan {
  return {
    products,
    steps: [
      `Search the web for current competitor evidence for ${products.slice(0, 3).join(", ")}${products.length > 3 ? " and the remaining products" : ""}.`,
      "Keep source links and snippets; mark simulated or unavailable prices instead of guessing.",
      "Create a downloadable CSV and verify its structure and row count.",
      "Prepare a sandbox-only vendor email and pause for your approval.",
    ],
  };
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Unknown tool error";
}

export function createApprovalToken(
  runId: string,
  payload: VendorEmailPayload,
): string {
  const value = ApprovalTokenSchema.parse({
    runId,
    expiresAt: Date.now() + 30 * 60 * 1000,
    payload,
  });
  const encoded = Buffer.from(JSON.stringify(value)).toString("base64url");
  const signature = createHmac("sha256", approvalSecret()).update(encoded).digest("base64url");
  return `${encoded}.${signature}`;
}

export function verifyApprovalToken(token: string): SignedApproval {
  const [encoded, suppliedSignature, extra] = token.split(".");
  if (!encoded || !suppliedSignature || extra !== undefined) {
    throw new Error("Invalid approval token.");
  }
  const expected = createHmac("sha256", approvalSecret()).update(encoded).digest();
  const supplied = Buffer.from(suppliedSignature, "base64url");
  if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) {
    throw new Error("Invalid approval signature.");
  }
  let decoded: unknown;
  try {
    decoded = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
  } catch {
    throw new Error("Invalid approval payload.");
  }
  const parsed = ApprovalTokenSchema.safeParse(decoded);
  if (!parsed.success) throw new Error("Invalid approval payload.");
  if (parsed.data.expiresAt <= Date.now()) throw new Error("Approval has expired.");
  return parsed.data;
}

function approvalSecret(): string {
  const configured = process.env.APPROVAL_SIGNING_SECRET;
  if (configured) {
    if (configured.length < 32) {
      throw new Error("APPROVAL_SIGNING_SECRET must contain at least 32 characters.");
    }
    return configured;
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error("APPROVAL_SIGNING_SECRET is required in production.");
  }
  globalThis.localApprovalSecret ??= randomBytes(32).toString("base64url");
  return globalThis.localApprovalSecret;
}

export function demoEvidence(product: string): SearchEvidence[] {
  return [
    {
      product,
      title: `Simulated demo search result for ${product}`,
      url: "https://example.test/demo-search",
      snippet:
        "SIMULATED DATA ONLY. Configure TAVILY_API_KEY for live web search. No competitor price was observed.",
      detectedPrice: "",
      mode: "simulated",
    },
  ];
}

export async function searchCompetitors(
  product: string,
  simulateFailure: boolean,
): Promise<SearchResponse> {
  if (simulateFailure) {
    throw new Error("Simulated search failure requested by the user.");
  }

  const apiKey = process.env.TAVILY_API_KEY;
  if (!apiKey) return { results: demoEvidence(product), mode: "simulated" };

  const response = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      api_key: apiKey,
      query: `${product} competitor price`,
      search_depth: "basic",
      max_results: 3,
      include_answer: false,
    }),
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) {
    throw new Error(`Tavily returned HTTP ${response.status}.`);
  }

  const data: unknown = await response.json();
  if (!isTavilyResponse(data) || data.results.length === 0) {
    throw new Error("Web search returned no usable results.");
  }

  const sourcedResults = data.results.filter(hasValidSourceUrl);
  if (sourcedResults.length === 0) {
    throw new Error("Web search returned no results with valid source URLs.");
  }

  return {
    mode: "live",
    results: sourcedResults.map((result) => ({
      product,
      title: result.title || "Untitled search result",
      url: result.url,
      snippet: result.content || "",
      detectedPrice: findPrice(`${result.title} ${result.content}`),
      mode: "live",
    })),
  };
}

function hasValidSourceUrl(
  result: { title?: string; url?: string; content?: string },
): result is { title?: string; url: string; content?: string } {
  if (!result.url) return false;
  try {
    const url = new URL(result.url);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function isTavilyResponse(
  value: unknown,
): value is { results: Array<{ title?: string; url?: string; content?: string }> } {
  if (!value || typeof value !== "object" || !("results" in value)) return false;
  const results = value.results;
  return (
    Array.isArray(results) &&
    results.every(
      (item) =>
        item !== null &&
        typeof item === "object" &&
        (!("title" in item) || item.title === undefined || typeof item.title === "string") &&
        (!("url" in item) || item.url === undefined || typeof item.url === "string") &&
        (!("content" in item) || item.content === undefined || typeof item.content === "string"),
    )
  );
}

function findPrice(text: string): string {
  const match = text.match(/(?:₹|INR\s?|Rs\.?\s?|[$€£]\s?)\s?\d[\d,]*(?:\.\d{1,2})?/i);
  return match?.[0]?.trim() ?? "";
}

export function createCsv(evidence: SearchEvidence[]): string {
  const headers = [
    "product",
    "competitor_or_result",
    "source_url",
    "detected_price",
    "evidence_mode",
    "snippet",
  ];
  const rows = evidence.map((item) => [
    item.product,
    item.title,
    item.url,
    item.detectedPrice,
    item.mode,
    item.snippet,
  ]);
  return [headers, ...rows]
    .map((row) => row.map(csvCell).join(","))
    .join("\r\n");
}

function csvCell(value: string): string {
  const safeValue = /^[\u0000-\u0020]*[=+\-@]/.test(value) ? `'${value}` : value;
  return `"${safeValue.replace(/"/g, '""')}"`;
}

export function createVendorEmail(products: string[]): VendorEmailPayload {
  const productList = products.map((product) => `- ${product}`).join("\n");
  return {
    to: "vendor-demo@example.test",
    subject: "Weekly stock and wholesale price check",
    body: [
      "Hello,",
      "",
      "Could you please confirm your current wholesale price and availability for these items?",
      productList,
      "",
      "This is a draft for review only. Please update any quantities or details before sending.",
      "",
      "Thank you",
      "Rajesh",
    ].join("\n"),
  };
}

export function newRunId(): string {
  return randomUUID();
}
