import { z } from "zod";

export const StartRequestSchema = z.object({
  goal: z.string().trim().min(8).max(1000),
  simulateFailure: z.boolean().default(false),
});

export const AgentPlanSchema = z.object({
  products: z.array(z.string().trim().min(1).max(100)).min(1).max(8),
  steps: z.array(z.string().trim().min(1).max(180)).min(3).max(6),
});

export const ApprovalRequestSchema = z.object({
  runId: z.string().uuid(),
  decision: z.enum(["approve", "reject"]),
  token: z.string().min(20).max(2000),
});

export type AgentPlan = z.infer<typeof AgentPlanSchema>;

export type SearchEvidence = {
  product: string;
  title: string;
  url: string;
  snippet: string;
  detectedPrice: string;
  mode: "live" | "simulated";
};

export type VendorEmailPayload = {
  to: string;
  subject: string;
  body: string;
};

export type AgentEvent =
  | { type: "phase"; phase: string; message: string }
  | { type: "plan"; plan: AgentPlan; mode: "gemini" | "fallback"; warning?: string }
  | {
      type: "log";
      id: string;
      tool: string;
      why: string;
      input: string;
      result: string;
      status: "success" | "warning" | "error";
      timestamp: string;
    }
  | {
      type: "approval_required";
      runId: string;
      token: string;
      payload: VendorEmailPayload;
      sandboxOnly: true;
    }
  | {
      type: "deliverable";
      filename: string;
      csv: string;
      verification: string[];
      rows: number;
    }
  | { type: "error"; message: string; recoverable: boolean };
