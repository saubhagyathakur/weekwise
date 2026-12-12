# Weekwise — weekly shop task agent

Weekwise is a PS-04 Open Innovation demo for **Rajesh, an independent electronics shop owner**. It turns his weekly competitor-price research into a transparent agent workflow:

1. Research product prices and preserve the source evidence.
2. Produce a downloadable CSV that separates live results from simulated fallback data.
3. Prepare a vendor email and stop for an explicit human decision.

The demo targets reducing an estimated **90 minutes of manual weekly work to 2 minutes**, or about **88 minutes saved**. These are a hackathon benchmark hypothesis, not a measured result.

## Architecture and tool schemas

| Tool | Input | Output | Safety |
| --- | --- | --- | --- |
| `web_search` (Tavily) | `{ product: string }` | `{ results: [{ title, url, snippet, detectedPrice, mode }] }` | Server-side key; simulated evidence is labeled; price is blank unless found in result text |
| `create_csv` | `SearchEvidence[]` | CSV text with product, source, price, evidence mode, and snippet | Read-only artifact generation |
| `prepare_vendor_email` | `{ products: string[] }` | `{ to, subject, body }` | Draft only; recipient uses reserved `.test` domain |
| `sandbox_email_action` | `{ runId, decision, token }` | Decision receipt | Requires explicit approval; verifies a signed, expiring payload; never sends email |

`StartRequestSchema`, `AgentPlanSchema`, and `ApprovalRequestSchema` in `lib/contracts.ts` validate the public request and event/action shapes. Gemini creates a structured plan when configured. Tool execution and gating are explicit server-side code rather than unconstrained model tool calls.

### State machine

`idle → planning → executing → awaiting_confirmation → completed`

The user may reject at `awaiting_confirmation`, leading to `rejected` with no action recorded. Planning/search/validation failures lead to `error`; search errors are surfaced and retried with clearly labeled simulated evidence. The failure toggle forces this recovery path. CSV verification checks the output header, row count, evidence labels, and price policy.

The SSE stream emits `phase`, `plan`, `log`, `deliverable`, `approval_required`, and `error` events. Every activity log includes the tool, rationale, input, result, status, and timestamp. The approval endpoint verifies a signed, expiring token and uses the exact server-signed payload rather than trusting a modified client copy.

> **Sandbox limitation:** approval tokens expire after 30 minutes. Mock action receipts are responses only and are not persisted. No live sheet or email integration exists.

## Folder structure

```text
app/
  api/agent/route.ts       # SSE workflow: plan, search, CSV, approval gate
  api/approval/route.ts    # approve/reject server-held exact payload
  globals.css              # responsive UI
  layout.tsx
  page.tsx                 # prompt, live stream, approval card, download
lib/
  agent.ts                 # Gemini plan, Tavily search, safe fallback, CSV, draft
  contracts.ts             # Zod schemas and stream/action types
.env.example
```

## Run locally

Requirements: Node.js 20.9+ and npm.

```bash
npm install
Copy-Item .env.example .env.local
# Set GOOGLE_GENERATIVE_AI_API_KEY and (optionally) TAVILY_API_KEY in .env.local
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). Without credentials, the app still runs with a deterministic plan and clearly labeled simulated search evidence. For live planning and search, add server-only keys:

```dotenv
GOOGLE_GENERATIVE_AI_API_KEY=...
TAVILY_API_KEY=...
```

Keys are read only by server routes and must never use a `NEXT_PUBLIC_` prefix. In production, set `APPROVAL_SIGNING_SECRET` to a random secret of at least 32 characters; local development generates an ephemeral per-process secret when it is omitted. The app does not call an email provider. Approving the displayed draft only returns a sandbox receipt.

## Demo walkthrough

1. Select one of the sample prompts or describe products to track.
2. Enable **Simulate tool failure** to see a surfaced search error and safe fallback.
3. Review the numbered plan and live tool events.
4. Download the CSV and inspect its self-verification checklist.
5. Review the exact `.test` email payload, then approve or reject it. Neither option sends an email.
