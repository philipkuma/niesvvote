// Minimal, safe rendering of notice bodies: "## " headings, "- " bullets, paragraphs.
// No HTML is ever injected.
export function RichText({ text }: { text: string }) {
  const blocks = text.replace(/\r\n/g, "\n").split(/\n{2,}/);
  return (
    <div>
      {blocks.map((b, i) => {
        if (b.startsWith("## ")) return <h2 key={i}>{b.slice(3)}</h2>;
        const lines = b.split("\n");
        if (lines.every((l) => /^\s*- /.test(l))) {
          return <ul key={i}>{lines.map((l, j) => <li key={j}>{l.replace(/^\s*- /, "")}</li>)}</ul>;
        }
        return <p key={i} style={{ whiteSpace: "pre-wrap" }}>{b}</p>;
      })}
    </div>
  );
}
