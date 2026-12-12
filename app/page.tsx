"use client";

import { FormEvent, useState } from "react";
import type { AgentEvent, AgentPlan, VendorEmailPayload } from "@/lib/contracts";

type LogEntry = Extract<AgentEvent, { type: "log" }>;
type Deliverable = Extract<AgentEvent, { type: "deliverable" }>;
type Phase = "idle" | "planning" | "executing" | "awaiting_confirmation" | "completed" | "rejected" | "error";

const examples = [
  "Track competitor prices for Anker 20W chargers, JBL Go 4 speakers, and USB-C cables.",
  "Research weekly market prices for Samsung 256GB microSD cards and 65W USB-C chargers.",
  "Compare online prices for Logitech M185 mice and wireless keyboards, then prepare a vendor check-in.",
];

export default function Home() {
  const [goal, setGoal] = useState(examples[0]);
  const [simulateFailure, setSimulateFailure] = useState(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [plan, setPlan] = useState<AgentPlan | null>(null);
  const [planMode, setPlanMode] = useState<"gemini" | "fallback" | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [approval, setApproval] = useState<{ runId: string; token: string; payload: VendorEmailPayload } | null>(null);
  const [deliverable, setDeliverable] = useState<Deliverable | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function startRun(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setPhase("planning");
    setPlan(null);
    setPlanMode(null);
    setLogs([]);
    setApproval(null);
    setDeliverable(null);
    setMessage("");

    try {
      const response = await fetch("/api/agent", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ goal, simulateFailure }),
      });
      if (!response.ok || !response.body) {
        const data = await response.json().catch(() => null);
        throw new Error(data?.error ?? `Agent request failed (HTTP ${response.status}).`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split("\n\n");
        buffer = frames.pop() ?? "";
        for (const frame of frames) {
          const line = frame.split("\n").find((part) => part.startsWith("data: "));
          if (!line) continue;
          handleEvent(JSON.parse(line.slice(6)) as AgentEvent);
        }
      }
      if (buffer.trim()) {
        const line = buffer.split("\n").find((part) => part.startsWith("data: "));
        if (line) handleEvent(JSON.parse(line.slice(6)) as AgentEvent);
      }
    } catch (error) {
      setPhase("error");
      setMessage(error instanceof Error ? error.message : "The run failed unexpectedly.");
    } finally {
      setBusy(false);
    }
  }

  function handleEvent(event: AgentEvent) {
    switch (event.type) {
      case "phase":
        setPhase(event.phase as Phase);
        setMessage(event.message);
        break;
      case "plan":
        setPlan(event.plan);
        setPlanMode(event.mode);
        if (event.warning) setMessage(event.warning);
        break;
      case "log":
        setLogs((current) => [...current, event]);
        break;
      case "deliverable":
        setDeliverable(event);
        break;
      case "approval_required":
        setApproval({ runId: event.runId, token: event.token, payload: event.payload });
        setPhase("awaiting_confirmation");
        setMessage("Research is ready. Review the exact sandbox action below.");
        break;
      case "error":
        setPhase("error");
        setMessage(event.message);
        break;
    }
  }

  async function decide(decision: "approve" | "reject") {
    if (!approval || busy) return;
    setBusy(true);
    try {
      const response = await fetch("/api/approval", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ runId: approval.runId, token: approval.token, decision }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Could not record your decision.");
      setApproval(null);
      setPhase(result.status);
      setMessage(result.message);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Approval could not be recorded.");
    } finally {
      setBusy(false);
    }
  }

  function downloadCsv() {
    if (!deliverable) return;
    const blob = new Blob([deliverable.csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = deliverable.filename;
    link.click();
    URL.revokeObjectURL(url);
  }

  const running = busy || phase === "planning" || phase === "executing";

  return (
    <main className="app-shell">
      <header className="topbar">
        <a className="brand" href="#" aria-label="Weekwise home">
          <span className="brand-mark">w</span>
          <span>weekwise<span className="brand-dot">.</span></span>
        </a>
        <div className="topbar-right">
          <span className="privacy-pill"><span /> Sandbox mode</span>
          <span className="avatar">R</span>
        </div>
      </header>

      <section className="hero">
        <div className="eyebrow"><span className="eyebrow-line" /> A LITTLE LESS BUSY, EVERY WEEK</div>
        <h1>Your weekly shop task,<br /><span>handled with care.</span></h1>
        <p className="hero-copy">
          Meet Rajesh, an independent electronics shop owner. Weekwise turns his weekly competitor
          price check into a transparent, reviewable workflow.
        </p>
        <div className="benchmark">
          <div className="benchmark-time"><strong>90</strong><span>min</span><small>manual, estimated</small></div>
          <div className="benchmark-arrow" aria-hidden="true">→</div>
          <div className="benchmark-time saved"><strong>2</strong><span>min</span><small>with Weekwise, target</small></div>
          <div className="benchmark-saved"><span>~88 min</span><small>estimated time saved / week</small></div>
        </div>
      </section>

      <section className="workspace">
        <form className="goal-card" onSubmit={startRun}>
          <div className="section-heading">
            <div>
              <span className="step-label">01 / YOUR TASK</span>
              <h2>What should I take care of?</h2>
            </div>
            <span className="sparkle" aria-hidden="true">✳</span>
          </div>
          <label className="sr-only" htmlFor="goal">Describe your weekly task</label>
          <textarea
            id="goal"
            value={goal}
            onChange={(event) => setGoal(event.target.value)}
            placeholder="e.g. Research competitor prices for the products I stock..."
            maxLength={1000}
            required
            minLength={8}
            disabled={running}
          />
          <div className="prompt-label">TRY A STARTER <span>Pick one to fill in the task</span></div>
          <div className="prompt-chips">
            {examples.map((example, index) => (
              <button
                className="prompt-chip"
                key={example}
                type="button"
                onClick={() => setGoal(example)}
                disabled={running}
              >
                <span>0{index + 1}</span>{example}
              </button>
            ))}
          </div>
          <div className="goal-footer">
            <label className="failure-toggle">
              <input
                type="checkbox"
                checked={simulateFailure}
                onChange={(event) => setSimulateFailure(event.target.checked)}
                disabled={running}
              />
              <span className="toggle-track"><span /></span>
              <span>Simulate tool failure</span>
              <span className="info-dot" title="Forces web search to fail once so you can see the safe fallback.">i</span>
            </label>
            <button className="run-button" disabled={running || goal.trim().length < 8}>
              {running ? <><span className="button-spinner" /> Working through it...</> : <>Make a plan <span>↗</span></>}
            </button>
          </div>
        </form>

        <aside className="guardrail-note">
          <span className="lock-icon" aria-hidden="true">⌑</span>
          <p><strong>You stay in control.</strong> Weekwise never sends an email or updates a live sheet. Review the exact action and approve it first.</p>
        </aside>
      </section>

      {(plan || logs.length > 0 || message) && (
        <section className="results">
          <div className="result-column">
            <div className="section-heading compact">
              <div>
                <span className="step-label">02 / THE RUN</span>
                <h2>Here’s what’s happening</h2>
              </div>
              <PhaseBadge phase={phase} />
            </div>
            {message && <p className={`status-message ${phase === "error" ? "error-text" : ""}`} role="status">{message}</p>}

            {plan && (
              <div className="plan-panel">
                <div className="panel-title">
                  <span className="panel-icon">✦</span>
                  <strong>Execution plan</strong>
                  <span className="mode-tag">{planMode === "gemini" ? "GEMINI" : "DEMO PLAN"}</span>
                </div>
                <ol className="plan-list">
                  {plan.steps.map((step, index) => <li key={`${index}-${step}`}><span>{String(index + 1).padStart(2, "0")}</span>{step}</li>)}
                </ol>
              </div>
            )}

            {logs.length > 0 && (
              <div className="stream-panel">
                <div className="panel-title">
                  <span className="live-dot" />
                  <strong>Live activity</strong>
                  <span className="log-count">{logs.length} EVENTS</span>
                </div>
                <div className="log-list" aria-live="polite">
                  {logs.map((log) => (
                    <article className="log-item" key={log.id}>
                      <span className={`log-status ${log.status}`} />
                      <div className="log-content">
                        <div className="log-topline"><strong>{log.tool}</strong><time>{new Date(log.timestamp).toLocaleTimeString()}</time></div>
                        <p><b>Why</b> {log.why}</p>
                        <p><b>Input</b> {log.input}</p>
                        <p className="log-result"><b>Result</b> {log.result}</p>
                      </div>
                    </article>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="deliverables-column">
            {approval && (
              <div className="approval-card">
                <div className="approval-top">
                  <span className="approval-icon">!</span>
                  <div><span className="step-label">ACTION NEEDS YOUR OK</span><h3>Review before proceeding</h3></div>
                </div>
                <p className="approval-copy">This exact draft will be recorded in a local sandbox only. It will <strong>not</strong> be emailed to anyone.</p>
                <div className="email-preview">
                  <div><span>TO</span><strong>{approval.payload.to}</strong></div>
                  <div><span>SUBJECT</span><strong>{approval.payload.subject}</strong></div>
                  <pre>{approval.payload.body}</pre>
                </div>
                <div className="approval-actions">
                  <button className="reject-button" onClick={() => decide("reject")} disabled={busy}>Reject</button>
                  <button className="approve-button" onClick={() => decide("approve")} disabled={busy}>Approve sandbox action <span>→</span></button>
                </div>
                <p className="no-side-effects">No action occurs unless you choose Approve.</p>
              </div>
            )}

            {deliverable && (
              <div className="deliverable-card">
                <div className="deliverable-header">
                  <div className="file-icon">CSV</div>
                  <div><span className="step-label">READY TO TAKE WITH YOU</span><h3>{deliverable.filename}</h3></div>
                </div>
                <p className="deliverable-description">{deliverable.rows} research row(s) · source links included · demo evidence is labeled.</p>
                <button className="download-button" onClick={downloadCsv}>Download report <span>↓</span></button>
                <div className="verification">
                  <strong><span>✓</span> Self-verification</strong>
                  {deliverable.verification.map((check) => <p key={check}><span>✓</span>{check}</p>)}
                </div>
              </div>
            )}

            {!approval && !deliverable && (
              <div className="empty-deliverable">
                <div className="empty-art"><span>↗</span><i /><b /></div>
                <h3>Your deliverable will land here</h3>
                <p>Run a task to get a source-linked report and a reviewable action draft.</p>
              </div>
            )}

            {phase === "completed" && <div className="completion-note"><span>✓</span>{message}</div>}
            {phase === "rejected" && <div className="completion-note rejected"><span>↩</span>{message}</div>}
          </div>
        </section>
      )}

      <footer className="footer">
        <span>WEEKWISE <span>·</span> PS-04 OPEN INNOVATION</span>
        <span>Transparent by design <span>✳</span></span>
      </footer>
    </main>
  );
}

function PhaseBadge({ phase }: { phase: Phase }) {
  const labels: Record<Phase, string> = {
    idle: "READY",
    planning: "PLANNING",
    executing: "IN PROGRESS",
    awaiting_confirmation: "NEEDS APPROVAL",
    completed: "COMPLETE",
    rejected: "REJECTED",
    error: "STOPPED SAFELY",
  };
  return <span className={`phase-badge ${phase}`}><span />{labels[phase]}</span>;
}
