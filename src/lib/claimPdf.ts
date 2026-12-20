import type { Attachment, Instance, Item } from '../db/schema';
import { getAttachmentBlob } from '../sync/engine';
import { isEmptyValue, itemTitle, unitValue, type Inventory } from './model';
import { displayValue, money } from './format';

export interface ClaimInfo {
  title: string;
  policyholder: string;
  address: string;
  insurer: string;
  policyNumber: string;
  claimNumber: string;
  lossDate: string;
  lossCause: string;
  notes: string;
}

export const emptyClaim: ClaimInfo = {
  title: 'Personal Property Inventory',
  policyholder: '',
  address: '',
  insurer: '',
  policyNumber: '',
  claimNumber: '',
  lossDate: '',
  lossCause: '',
  notes: '',
};

export interface ClaimEntry {
  item: Item;
  units: Instance[];
}

export interface ClaimOptions {
  photos: 0 | 1 | 4;
  details: boolean;
}

/** The built-in PDF fonts only cover Latin-1, so tidy anything else away. */
const pdfText = (s: unknown) =>
  String(s ?? '')
    .replace(/›/g, '>')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/…/g, '...')
    .replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF€]/g, '')
    .trim();

const where = (inv: Inventory, u: Instance) =>
  u.status === 'active' ? inv.pathString(u.containerId) : `${u.archivedFromPath || inv.pathString(u.archivedFromContainerId ?? null)} (${u.status})`;

/** Photo as a JPEG data URL no larger than `edge` px, plus its size. */
async function photoData(a: Attachment, edge: number): Promise<{ url: string; w: number; h: number } | null> {
  const blob = await getAttachmentBlob(a).catch(() => null);
  const src = blob ? await createImageBitmap(blob).catch(() => null) : null;
  if (!src) {
    if (!a.thumb) return null;
    const img = new Image();
    img.src = a.thumb;
    await img.decode().catch(() => null);
    return img.naturalWidth ? { url: a.thumb, w: img.naturalWidth, h: img.naturalHeight } : null;
  }
  const scale = Math.min(1, edge / Math.max(src.width, src.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(src.width * scale);
  canvas.height = Math.round(src.height * scale);
  canvas.getContext('2d')!.drawImage(src, 0, 0, canvas.width, canvas.height);
  return { url: canvas.toDataURL('image/jpeg', 0.72), w: canvas.width, h: canvas.height };
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

/** An insurer-friendly PDF: claim details, a schedule of items with totals, then a page section per item with photos. */
export async function buildClaimPdf(inv: Inventory, entries: ClaimEntry[], info: ClaimInfo, opts: ClaimOptions, onProgress?: (msg: string) => void): Promise<Blob> {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const doc = new jsPDF({ unit: 'pt', format: 'letter' });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 44;
  const green: [number, number, number] = [46, 125, 91];
  const ink: [number, number, number] = [43, 37, 33];
  const muted: [number, number, number] = [125, 113, 104];
  const prepared = new Date().toLocaleDateString(undefined, { dateStyle: 'long' });

  const rows = entries.map((e, i) => {
    const vals = e.units.map((u) => unitValue(e.item, u));
    const paid = e.units.map((u) => Number(u.values.purchasePrice) * (u.qty || 1)).filter((n) => Number.isFinite(n));
    const replace = vals.some((v) => v.basis !== 'none') ? sum(vals.map((v) => v.value)) : null;
    const serials = [...new Set(e.units.map((u) => String(u.values.serialNumber ?? '')).filter(Boolean))];
    const dates = [...new Set(e.units.map((u) => String(u.values.purchaseDate ?? '')).filter(Boolean))];
    return {
      n: i + 1,
      title: itemTitle(e.item),
      sub: [e.item.values.brand, e.item.values.model].filter((x) => !isEmptyValue(x)).join(' '),
      where: [...new Set(e.units.map((u) => where(inv, u)))].join('; '),
      qty: sum(e.units.map((u) => u.qty || 1)),
      serial: serials.join(', '),
      date: dates.map((d) => displayValue(d, 'date')).join(', '),
      paid: paid.length ? sum(paid) : null,
      value: replace,
    };
  });
  const totalPaid = sum(rows.map((r) => r.paid ?? 0));
  const totalValue = sum(rows.map((r) => r.value ?? 0));

  // ---------------------------------------------------------------- header / footer on each page
  const decorate = () => {
    const pages = doc.getNumberOfPages();
    for (let p = 1; p <= pages; p++) {
      doc.setPage(p);
      doc.setDrawColor(...green);
      doc.setLineWidth(2);
      doc.line(M, 30, W - M, 30);
      doc.setFontSize(8);
      doc.setTextColor(...muted);
      doc.text(pdfText([info.title, info.claimNumber && `Claim ${info.claimNumber}`, info.policyholder].filter(Boolean).join('  |  ')), M, 24);
      doc.text(`Page ${p} of ${pages}`, W - M, H - 22, { align: 'right' });
      doc.text(`Prepared ${pdfText(prepared)} with Rembry`, M, H - 22);
    }
  };

  // ---------------------------------------------------------------- cover / claim details
  let y = 64;
  doc.setTextColor(...ink);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(22);
  doc.text(pdfText(info.title || emptyClaim.title), M, y);
  y += 24;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  doc.setTextColor(...muted);
  doc.text(`Prepared ${pdfText(prepared)}`, M, y);
  y += 20;

  const facts: [string, string][] = (
    [
      ['Policyholder', info.policyholder],
      ['Address', info.address],
      ['Insurance company', info.insurer],
      ['Policy number', info.policyNumber],
      ['Claim number', info.claimNumber],
      ['Date of loss', info.lossDate ? displayValue(info.lossDate, 'date') : ''],
      ['Cause of loss', info.lossCause],
    ] as [string, string][]
  ).filter(([, v]) => v && v.trim());
  facts.push(['Items listed', `${rows.length} items, ${sum(rows.map((r) => r.qty))} units`]);
  facts.push(['Total price paid', money(totalPaid)]);
  facts.push(['Total replacement value', money(totalValue)]);

  autoTable(doc, {
    startY: y,
    margin: { left: M, right: M },
    body: facts.map(([k, v]) => [pdfText(k), pdfText(v)]),
    theme: 'plain',
    styles: { fontSize: 10.5, cellPadding: { top: 4, bottom: 4, left: 0, right: 8 }, textColor: ink },
    columnStyles: { 0: { fontStyle: 'bold', cellWidth: 150, textColor: muted } },
  });
  y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 12;
  if (info.notes.trim()) {
    doc.setFontSize(10.5);
    doc.setTextColor(...ink);
    const lines = doc.splitTextToSize(pdfText(info.notes), W - 2 * M);
    doc.text(lines, M, y + 6);
    y += 6 + lines.length * 13;
  }

  // ---------------------------------------------------------------- schedule
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(...ink);
  doc.text('Schedule of items', M, y + 22);
  autoTable(doc, {
    startY: y + 32,
    margin: { left: M, right: M, top: 44, bottom: 40 },
    head: [['#', 'Item', 'Location', 'Qty', 'Serial no.', 'Purchased', 'Price paid', 'Retail / value']],
    body: rows.map((r) => [
      r.n,
      pdfText(r.sub && r.sub !== r.title ? `${r.title}\n${r.sub}` : r.title),
      pdfText(r.where),
      r.qty,
      pdfText(r.serial),
      pdfText(r.date),
      r.paid === null ? '' : pdfText(money(r.paid)),
      r.value === null ? '' : pdfText(money(r.value)),
    ]),
    foot: [['', 'Total', '', sum(rows.map((r) => r.qty)), '', '', pdfText(money(totalPaid)), pdfText(money(totalValue))]],
    styles: { fontSize: 8.5, cellPadding: 4, textColor: ink, valign: 'top' },
    headStyles: { fillColor: green, textColor: 255, fontStyle: 'bold' },
    footStyles: { fillColor: [245, 239, 230], textColor: ink, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [251, 248, 243] },
    columnStyles: {
      0: { cellWidth: 22, halign: 'right' },
      1: { cellWidth: 130 },
      3: { cellWidth: 28, halign: 'right' },
      6: { halign: 'right', cellWidth: 62 },
      7: { halign: 'right', cellWidth: 66 },
    },
    showFoot: 'lastPage',
  });

  // ---------------------------------------------------------------- one section per item
  if (opts.details) {
    doc.addPage();
    y = 52;
    for (const [i, e] of entries.entries()) {
      onProgress?.(`Item ${i + 1} of ${entries.length}`);
      const it = e.item;
      const photoIds = opts.photos
        ? [...new Set([it.coverId, ...it.attachments, ...e.units.flatMap((u) => u.attachments)].filter(Boolean) as string[])]
            .map((id) => inv.attachments.get(id))
            .filter((a): a is Attachment => !!a && a.kind === 'photo')
            .slice(0, opts.photos)
        : [];
      const photos = (await Promise.all(photoIds.map((a) => photoData(a, 900)))).filter(Boolean) as { url: string; w: number; h: number }[];

      // Fields to list: item fields, then each unit's.
      const lines: [string, string][] = [];
      for (const [k, v] of Object.entries(it.values)) {
        if (k === 'name' || isEmptyValue(v)) continue;
        const f = inv.fields.find((x) => x.key === k);
        const text =
          f?.type === 'items'
            ? String(v)
                .split(',')
                .map((id) => inv.items.find((x) => x.id === id.trim()))
                .filter(Boolean)
                .map((x) => itemTitle(x!))
                .join(', ')
            : displayValue(v, f?.type ?? 'text');
        if (text) lines.push([inv.labelFor(k), text]);
      }
      e.units.forEach((u, ui) => {
        const tag = e.units.length > 1 ? `Unit ${ui + 1}: ` : '';
        lines.push([`${tag}Location`, where(inv, u)]);
        if ((u.qty || 1) > 1) lines.push([`${tag}Quantity`, String(u.qty)]);
        for (const [k, v] of Object.entries(u.values)) {
          if (isEmptyValue(v)) continue;
          const f = inv.fields.find((x) => x.key === k);
          lines.push([`${tag}${inv.labelFor(k)}`, displayValue(v, f?.type ?? 'text')]);
        }
        if (u.archiveNote) lines.push([`${tag}Note`, u.archiveNote]);
      });
      const docs = [...it.attachments, ...e.units.flatMap((u) => u.attachments)]
        .map((id) => inv.attachments.get(id))
        .filter((a): a is Attachment => !!a && a.kind === 'document');
      if (docs.length) lines.push(['Documents on file', docs.map((d) => d.name).join(', ')]);

      // Measure, then break the page if it won't fit.
      const photoH = photos.length ? 150 : 0;
      const textW = W - 2 * M;
      doc.setFontSize(9.5);
      const wrapped = lines.map(([, v]) => doc.splitTextToSize(pdfText(v), textW - 150) as string[]);
      const textH = sum(wrapped.map((w) => Math.max(1, w.length) * 12 + 3));
      const need = 30 + photoH + (photoH ? 10 : 0) + textH + 18;
      if (y + Math.min(need, H - 120) > H - 50) {
        doc.addPage();
        y = 52;
      }

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(13);
      doc.setTextColor(...ink);
      doc.text(pdfText(`${i + 1}. ${itemTitle(it)}`), M, y + 12);
      const r = rows[i];
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(10);
      doc.setTextColor(...muted);
      doc.text(pdfText([r.value !== null && `Replacement ${money(r.value)}`, r.qty > 1 && `Qty ${r.qty}`].filter(Boolean).join('  |  ')), W - M, y + 12, { align: 'right' });
      y += 24;

      if (photos.length) {
        let x = M;
        for (const p of photos) {
          const h = photoH;
          const w = Math.min((p.w / p.h) * h, (textW - 10 * (photos.length - 1)) / photos.length);
          const hh = (w / p.w) * p.h;
          doc.addImage(p.url, 'JPEG', x, y, w, hh);
          x += w + 10;
        }
        y += photoH + 10;
      }

      doc.setFontSize(9.5);
      lines.forEach(([k], li) => {
        const w = wrapped[li];
        if (y + w.length * 12 > H - 50) {
          doc.addPage();
          y = 52;
        }
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(...muted);
        doc.text(pdfText(k), M, y + 9);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(...ink);
        doc.text(w, M + 150, y + 9);
        y += Math.max(1, w.length) * 12 + 3;
      });
      doc.setDrawColor(230, 222, 210);
      doc.setLineWidth(0.6);
      doc.line(M, y + 6, W - M, y + 6);
      y += 18;
    }
  }

  decorate();
  return doc.output('blob');
}

/** Item + unit pairs for a set of export rows ("itemId" or "itemId:unitId"). */
export function claimEntries(inv: Inventory, rowIds: string[], unitsFor: (it: Item) => Instance[]): ClaimEntry[] {
  const byItem = new Map<string, Set<string> | 'all'>();
  for (const id of rowIds) {
    const [itemId, unitId] = id.split(':');
    if (!unitId) byItem.set(itemId, 'all');
    else if (byItem.get(itemId) !== 'all') byItem.set(itemId, new Set([...((byItem.get(itemId) as Set<string>) ?? []), unitId]));
  }
  const out: ClaimEntry[] = [];
  for (const [itemId, pick] of byItem) {
    const it = inv.items.find((x) => x.id === itemId);
    if (!it) continue;
    const units = pick === 'all' ? unitsFor(it) : it.instances.filter((u) => pick.has(u.id));
    if (units.length) out.push({ item: it, units });
  }
  return out;
}

