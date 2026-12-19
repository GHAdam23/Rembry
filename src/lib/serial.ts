/** Picks likely serial numbers out of OCR text from a label, best first. */
export function serialCandidates(text: string, barcodes: string[] = []): string[] {
  const out: { v: string; score: number }[] = [];
  const push = (v: string, score: number) => {
    v = v.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '');
    if (v.length < 4 || v.length > 40) return;
    const hit = out.find((x) => x.v.toUpperCase() === v.toUpperCase());
    if (hit) hit.score = Math.max(hit.score, score) + 1;
    else out.push({ v, score });
  };
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const label = /\b(?:S\s*\/\s*N|SN|SER(?:IAL)?\.?(?:\s*(?:NO|NUMBER|NUM|#))?\.?)\s*[:#.\-]?\s*([A-Z0-9][A-Z0-9\-\/.]{3,})/i;
  lines.forEach((l, i) => {
    const m = l.match(label);
    if (m && !/^(?:NO|NUMBER|NUM)\.?$/i.test(m[1])) push(m[1], 100);
    // "Serial No." on its own line, value on the next.
    else if (/^(?:S\/N|SN|SERIAL(?:\s*(?:NO|NUMBER|#))?)\.?:?$/i.test(l) && lines[i + 1]) push(lines[i + 1].split(/\s+/)[0], 90);
  });
  for (const b of barcodes) push(b, 80);
  const tokens = text.split(/[\s,;|]+/);
  for (const t of tokens) {
    const v = t.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '');
    const digits = (v.match(/\d/g) ?? []).length;
    const letters = (v.match(/[A-Za-z]/g) ?? []).length;
    if (v.length >= 6 && digits >= 3 && letters >= 1) push(v, 40 + Math.min(v.length, 16));
    else if (v.length >= 7 && digits === v.length) push(v, 30 + Math.min(v.length, 16));
  }
  // Model / part numbers are less likely to be what we want.
  const modelish = new Set<string>();
  for (const l of lines) {
    const m = l.match(/\b(?:MODEL|MOD|P\/N|PN|PART|REF|TYPE)\b\.?\s*(?:NO\.?)?\s*[:#.\-]?\s*([A-Z0-9][A-Z0-9\-\/.]{2,})/i);
    if (m) modelish.add(m[1].toUpperCase());
  }
  for (const x of out) if (modelish.has(x.v.toUpperCase())) x.score -= 50;
  return out.sort((a, b) => b.score - a.score).map((x) => x.v).slice(0, 6);
}
