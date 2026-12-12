import { NextRequest } from "next/server";
import { ApprovalRequestSchema } from "@/lib/contracts";
import { verifyApprovalToken } from "@/lib/agent";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }
  const parsed = ApprovalRequestSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "A valid run ID, token, and decision are required." }, { status: 400 });
  }

  let signedApproval;
  try {
    signedApproval = verifyApprovalToken(parsed.data.token);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invalid approval token.";
    return Response.json({ error: message }, { status: message.includes("expired") ? 410 : 400 });
  }
  if (signedApproval.runId !== parsed.data.runId) {
    return Response.json({ error: "Approval token does not match this run." }, { status: 403 });
  }

  if (parsed.data.decision === "reject") {
    return Response.json({
      status: "rejected",
      message: "Rejected. The mock email was not recorded or sent.",
      payload: signedApproval.payload,
    });
  }

  return Response.json({
    status: "completed",
    message: "Approved and recorded in the sandbox. No email was sent.",
    payload: signedApproval.payload,
    sandboxRecord: {
      id: parsed.data.runId,
      type: "mock-email-approval",
      createdAt: new Date().toISOString(),
      recipient: signedApproval.payload.to,
    },
  });
}
