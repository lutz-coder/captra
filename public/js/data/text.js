// HTML from outside (Goodreads widgets, Google Books) to plain text.
// The result is always shown escaped, so this is about clean text, not about safety. Still done
// thoroughly: tags are removed until none are left (so "<scr<b>ipt>" does not leave "<script>"),
// and entities are decoded in one pass (so "&amp;lt;" stays "&lt;" instead of becoming "<").

const NAMED = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

export function decodeEntities(text) {
  return String(text ?? "").replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (whole, code) => {
    const named = NAMED[code.toLowerCase()];
    if (named) return named;
    if (code[0] !== "#") return whole;
    const n = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
    return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : whole;
  });
}

// Removes all tags; a lone "<" or ">" left over from broken HTML goes too.
export function stripTags(html) {
  let text = String(html ?? "");
  for (let before = null; before !== text;) {
    before = text;
    text = text.replace(/<[^<>]*>/g, "");
  }
  return text.replace(/[<>]/g, "");
}

// Line breaks first (<br> → "\n", </p> → empty line), then tags, then entities
export function htmlToText(html) {
  const text = String(html ?? "").replace(/<\s*br\s*\/?>/gi, "\n").replace(/<\/p>\s*/gi, "\n\n");
  return decodeEntities(stripTags(text));
}
