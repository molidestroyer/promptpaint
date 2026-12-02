// Text edited in place → the value of the field. Pure string work, tested in Node.
// Rich fields: <em>, <i>, <b>, <strong> → *accent*, <br> or a new block → | (new line).

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ' };
const decode = (s: string): string => s.replace(/&(#\d+|#x[0-9a-f]+|[a-z]+\d*);/gi, (m, e: string) => {
  const k = e.toLowerCase();
  if (ENTITIES[k] !== undefined) return ENTITIES[k];
  if (k.startsWith('#x')) return String.fromCodePoint(parseInt(k.slice(2), 16));
  if (k.startsWith('#')) return String.fromCodePoint(Number(k.slice(1)));
  return m;
});

export function htmlToValue(html: string, rich: boolean): string {
  let s = html.replace(/​/g, '');
  if (rich) {
    s = s.replace(/<\s*(em|i|b|strong)\b[^>]*>([\s\S]*?)<\/\s*\1\s*>/gi, (_m, _t: string, inner: string) => {
      const t = inner.replace(/<[^>]*>/g, '');
      return t.trim() ? `*${t.replace(/\*/g, '')}*` : t;
    });
    s = s.replace(/<br\s*\/?>/gi, '|').replace(/<\/(div|p)>\s*<(div|p)[^>]*>/gi, '|').replace(/<(div|p)[^>]*>/gi, '|');
  } else {
    s = s.replace(/<br\s*\/?>/gi, ' ');
  }
  s = decode(s.replace(/<[^>]*>/g, ''));
  s = s.replace(/[ \t\r\n]+/g, ' ');
  if (rich) s = s.replace(/\s*\|\s*/g, '|').replace(/\|{2,}/g, '|').replace(/^\||\|$/g, '').replace(/\*\*/g, '');
  return s.trim();
}

/** Characters left for a field with a max length (negative = too long). */
export const charsLeft = (value: string, max: number | undefined): number | null =>
  (max ? max - value.replace(/[*|]/g, '').length : null);
