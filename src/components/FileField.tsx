"use client";
import { useState } from "react";

/** File input that refuses oversize files before upload (the host rejects large requests with an unhelpful error). */
export function FileField({ id, name, accept, maxMb, label }: { id: string; name: string; accept: string; maxMb: number; label: string }) {
  const [err, setErr] = useState<string | null>(null);
  return (
    <>
      <input id={id} name={name} type="file" accept={accept} required aria-label={label} aria-describedby={err ? `${id}-err` : undefined}
        onChange={(ev) => {
          const f = ev.currentTarget.files?.[0];
          if (f && f.size > maxMb * 1024 * 1024) {
            setErr(`This file is ${(f.size / 1024 / 1024).toFixed(1)} MB. The limit is ${maxMb} MB: scan at a lower resolution or compress the PDF.`);
            ev.currentTarget.value = "";
          } else setErr(null);
        }} />
      {err && <p id={`${id}-err`} className="small" style={{ color: "var(--bad, #A12622)", margin: "6px 0 0" }} role="alert">{err}</p>}
    </>
  );
}
