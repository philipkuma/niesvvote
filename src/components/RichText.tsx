import { Fragment, type ReactNode } from "react";
import { parseBlocks } from "@/lib/email-render";

// Safe rendering of notice bodies: "## " headings, "- " bullets, "1. " steps, | tables |, **bold**.
// Text is rendered as React text nodes; no HTML is ever injected.
function inline(text: string): ReactNode {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") ? <strong key={i}>{part.slice(2, -2)}</strong> : <Fragment key={i}>{part}</Fragment>);
}

export function RichText({ text }: { text: string }) {
  return (
    <div>
      {parseBlocks(text).map((b, i) => {
        if (b.t === "h") return <h2 key={i}>{inline(b.text)}</h2>;
        if (b.t === "ul") return <ul key={i}>{b.items.map((x, j) => <li key={j}>{inline(x)}</li>)}</ul>;
        if (b.t === "ol") return <ol key={i}>{b.items.map((x, j) => <li key={j}>{inline(x)}</li>)}</ol>;
        if (b.t === "table") {
          const head = b.header ? b.rows[0] : null;
          const body = b.header ? b.rows.slice(1) : b.rows;
          return (
            <div className="tablewrap" key={i}><table>
              {head && <thead><tr>{head.map((c, j) => <th key={j}>{inline(c)}</th>)}</tr></thead>}
              <tbody>{body.map((r, j) => <tr key={j}>{r.map((c, k) => <td key={k}>{inline(c)}</td>)}</tr>)}</tbody>
            </table></div>
          );
        }
        return <p key={i} style={{ whiteSpace: "pre-wrap" }}>{b.lines.map((l, j) => <Fragment key={j}>{j > 0 && "\n"}{inline(l)}</Fragment>)}</p>;
      })}
    </div>
  );
}
