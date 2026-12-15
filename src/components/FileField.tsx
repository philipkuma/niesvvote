"use client";
import { useEffect, useRef, useState } from "react";

const START = "nomination-upload-start";

/**
 * File input that refuses oversize files before upload (the host rejects large requests with an unhelpful error).
 * With `autoUpload`, choosing a file submits its form straight away, and every other auto-upload field on the page
 * is disabled until the page comes back, so a candidate cannot choose several files and lose all but one.
 */
export function FileField({ id, name, accept, maxMb, label, autoUpload = false }: {
  id: string; name: string; accept: string; maxMb: number; label: string; autoUpload?: boolean;
}) {
  const [err, setErr] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!autoUpload) return;
    const onStart = (ev: Event) => { if ((ev as CustomEvent).detail !== id) setBlocked(true); };
    window.addEventListener(START, onStart);
    // If the page does not come back (network trouble), let the candidate try again.
    const t = uploading || blocked ? setTimeout(() => { setUploading(false); setBlocked(false); }, 90_000) : undefined;
    return () => { window.removeEventListener(START, onStart); if (t) clearTimeout(t); };
  }, [autoUpload, id, uploading, blocked]);

  return (
    <>
      <input ref={ref} id={id} name={name} type="file" accept={accept} required aria-label={label} disabled={uploading || blocked}
        aria-describedby={err ? `${id}-err` : undefined}
        onChange={(ev) => {
          const input = ev.currentTarget;
          const f = input.files?.[0];
          if (f && f.size > maxMb * 1024 * 1024) {
            setErr(`This file is ${(f.size / 1024 / 1024).toFixed(1)} MB. The limit is ${maxMb} MB: scan at a lower resolution or compress the PDF.`);
            input.value = "";
            return;
          }
          setErr(null);
          if (autoUpload && f && input.form) {
            // Submit first: the form's data is read now, before this input is disabled below.
            input.form.requestSubmit();
            setUploading(true);
            window.dispatchEvent(new CustomEvent(START, { detail: id }));
          }
        }} />
      {uploading && <p className="small" style={{ margin: "6px 0 0" }} role="status">Uploading {label.toLowerCase()}…</p>}
      {blocked && !uploading && <p className="small muted" style={{ margin: "6px 0 0" }}>Wait for the current upload to finish.</p>}
      {err && <p id={`${id}-err`} className="small" style={{ color: "var(--bad, #A12622)", margin: "6px 0 0" }} role="alert">{err}</p>}
    </>
  );
}
