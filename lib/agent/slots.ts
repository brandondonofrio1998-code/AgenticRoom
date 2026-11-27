const SLOT_RE = /<[^>]*\sdata-copy="([^"]+)"[^>]*>([^<]*)</g;

export function readSlots(html: string): Record<string, string> {
  const slots: Record<string, string> = {};
  for (const match of html.matchAll(SLOT_RE)) {
    slots[match[1]] = decodeText(match[2].trim());
  }
  return slots;
}

export function setSlot(html: string, key: string, value: string): string {
  if (!/^[a-z0-9-]+$/.test(key)) return html;
  const pattern = new RegExp(
    `(<[^>]*\\sdata-copy="${key}"[^>]*>)([^<]*)(<)`,
    "g",
  );
  return html.replace(pattern, (_all, open: string, _inner: string, close: string) => {
    return `${open}${escapeText(value)}${close}`;
  });
}

function escapeText(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function decodeText(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}
