"use client";
import { useEffect, useRef, useState } from "react";

type P = { total: number; sent: number; failed: number; remaining: number; done: boolean };

/** Drives an announcement send: calls the batch endpoint until every delivery is settled. Safe to reload. */
export function SendProgress({ id, initial }: { id: string; initial: P }) {
  const [p, setP] = useState<P>(initial);
  const [err, setErr] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const running = useRef(false);

  useEffect(() => {
    if (p.done || paused || running.current) return;
    running.current = true;
    let cancelled = false;
    (async () => {
      let failures = 0;
      while (!cancelled) {
        try {
          const r = await fetch(`/api/admin/broadcasts/${id}/process`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
          const body = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error(body.error ?? `The server answered ${r.status}`);
          setP(body as P);
          setErr(null);
          failures = 0;
          if ((body as P).done) { window.location.reload(); break; }
        } catch (e) {
          failures++;
          setErr((e as Error).message);
          if (failures >= 5) { setPaused(true); break; }
          await new Promise((res) => setTimeout(res, 3000 * failures));
        }
      }
      running.current = false;
    })();
    return () => { cancelled = true; };
  }, [id, p.done, paused]);

  const pct = p.total ? Math.round(((p.sent + p.failed) / p.total) * 100) : 0;
  return (
    <div className="card" aria-live="polite">
      <p><strong>{p.done ? "Finished." : paused ? "Paused." : "Sending… keep this page open."}</strong> {p.sent.toLocaleString("en-NG")} of {p.total.toLocaleString("en-NG")} sent{p.failed ? `, ${p.failed.toLocaleString("en-NG")} failed` : ""}.</p>
      <div style={{ height: 10, background: "var(--line, #DCE0EA)", borderRadius: 6, overflow: "hidden" }}>
        <div style={{ width: `${pct}%`, height: "100%", background: "var(--brand, #1F2B66)", transition: "width .4s" }} />
      </div>
      {err && <p className="small muted" style={{ marginTop: 10 }}>Last problem: {err}{paused ? "" : " Retrying…"}</p>}
      {paused && <div className="actions"><button className="btn primary" type="button" onClick={() => { setErr(null); setPaused(false); }}>Resume sending</button></div>}
      <p className="small muted" style={{ marginTop: 10 }}>If you close this page, sending pauses. Open it again to carry on: nobody receives the email twice.</p>
    </div>
  );
}
