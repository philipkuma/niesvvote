"use client";
import { useEffect, useState } from "react";

/** Lets the member request a new code once a short wait has passed. */
export function ResendButton({ waitSeconds = 60 }: { waitSeconds?: number }) {
  const [left, setLeft] = useState(waitSeconds);
  useEffect(() => {
    if (left <= 0) return;
    const t = setTimeout(() => setLeft((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [left]);
  return (
    <button className="btn secondary" type="submit" disabled={left > 0} aria-live="polite">
      {left > 0 ? `Resend code in ${left}s` : "Resend code"}
    </button>
  );
}
