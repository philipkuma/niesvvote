"use client";
import { useCallback, useEffect, useRef, useState } from "react";

type Status =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "saved"; at: Date }
  | { kind: "offline" }
  | { kind: "signed_out" }
  | { kind: "closed" };

type Backup = { savedAt: number; synced: boolean; data: Record<string, string> };

const DELAY_MS = 1500;

/**
 * Saves the online nomination form as the member types, keeps a copy on the
 * device, and offers to restore that copy if it is newer than the server's.
 */
export function DraftAutosave({ formElementId, formId, serverUpdatedAt, signInHref }: {
  formElementId: string; formId: string; serverUpdatedAt: string; signInHref: string;
}) {
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [restore, setRestore] = useState<Backup | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef(false);
  const key = `nomination-draft:${formId}`;

  const formEl = () => document.getElementById(formElementId) as HTMLFormElement | null;

  const collect = useCallback((): Record<string, string> => {
    const f = formEl();
    const out: Record<string, string> = {};
    if (!f) return out;
    for (const el of Array.from(f.elements) as Array<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) {
      if (!el.name || el.name.startsWith("$") || el.name === "form_id" || el.disabled) continue;
      if (el instanceof HTMLInputElement && el.type === "checkbox") { if (el.checked) out[el.name] = "on"; continue; }
      out[el.name] = el.value;
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formElementId]);

  const writeBackup = useCallback((b: Backup) => {
    try { localStorage.setItem(key, JSON.stringify(b)); } catch { /* storage unavailable: server save still works */ }
  }, [key]);

  const save = useCallback(async () => {
    const data = collect();
    pending.current = false;
    setStatus({ kind: "saving" });
    try {
      const r = await fetch(`/api/nominations/${formId}/draft`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data), credentials: "same-origin",
      });
      if (r.status === 401) { setStatus({ kind: "signed_out" }); return; }
      if (r.status === 409) { setStatus({ kind: "closed" }); return; }
      if (!r.ok) throw new Error(String(r.status));
      writeBackup({ savedAt: Date.now(), synced: true, data });
      setStatus({ kind: "saved", at: new Date() });
    } catch {
      pending.current = true;
      setStatus({ kind: "offline" });
    }
  }, [collect, formId, writeBackup]);

  const onEdit = useCallback(() => {
    pending.current = true;
    writeBackup({ savedAt: Date.now(), synced: false, data: collect() });
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(save, DELAY_MS);
  }, [collect, save, writeBackup]);

  useEffect(() => {
    const f = formEl();
    if (!f) return;
    f.addEventListener("input", onEdit);
    f.addEventListener("change", onEdit);
    const beforeUnload = (ev: BeforeUnloadEvent) => { if (pending.current) { ev.preventDefault(); ev.returnValue = ""; } };
    window.addEventListener("beforeunload", beforeUnload);
    const online = () => { if (pending.current) save(); };
    window.addEventListener("online", online);
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        const b = JSON.parse(raw) as Backup;
        const current = JSON.stringify(collect());
        if (!b.synced && b.savedAt > Date.parse(serverUpdatedAt) && JSON.stringify(b.data) !== current) setRestore(b);
      }
    } catch { /* ignore a corrupt backup */ }
    return () => {
      f.removeEventListener("input", onEdit);
      f.removeEventListener("change", onEdit);
      window.removeEventListener("beforeunload", beforeUnload);
      window.removeEventListener("online", online);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onEdit, save]);

  const applyRestore = () => {
    const f = formEl();
    if (!f || !restore) return;
    for (const el of Array.from(f.elements) as Array<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) {
      if (!el.name || el.name === "form_id" || el.name.startsWith("$") || (el as HTMLInputElement).readOnly) continue;
      if (el instanceof HTMLInputElement && el.type === "checkbox") el.checked = restore.data[el.name] === "on";
      else if (restore.data[el.name] !== undefined) el.value = restore.data[el.name];
    }
    setRestore(null);
    save();
  };

  const time = (d: Date) => d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

  return (
    <>
      {restore && (
        <div className="alert info" role="status">
          This device has answers from {new Date(restore.savedAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })} that were not saved to the portal.
          <div className="actions" style={{ marginTop: 10 }}>
            <button type="button" className="btn small primary" onClick={applyRestore}>Restore those answers</button>
            <button type="button" className="btn small secondary" onClick={() => { writeBackup({ ...restore, synced: true }); setRestore(null); }}>Keep what is shown</button>
          </div>
        </div>
      )}
      <div className={`savebar ${status.kind}`} role="status" aria-live="polite">
        {status.kind === "idle" && <span>Your answers save automatically as you type.</span>}
        {status.kind === "saving" && <span>Saving…</span>}
        {status.kind === "saved" && <span><span className="dot" aria-hidden="true" /> All changes saved at {time(status.at)}</span>}
        {status.kind === "offline" && <span>Not saved: no connection. Your answers are kept on this device and will save when you are back online.</span>}
        {status.kind === "signed_out" && (
          <span>You have been signed out. Your answers are kept on this device. <a href={signInHref}>Sign in again</a> to save them.</span>
        )}
        {status.kind === "closed" && <span>This form can no longer be edited.</span>}
      </div>
    </>
  );
}
