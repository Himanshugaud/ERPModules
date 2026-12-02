import type { InventoryItem, Lookup } from "../api/client";

export type LineRow = { itemId: string; itemText?: string; qty: string; uomId: string; notes: string };

export const emptyLine = (): LineRow => ({ itemId: "", qty: "", uomId: "", notes: "" });

type ItemRef = Pick<InventoryItem, "id" | "code" | "name"> & { baseUomId?: string };

export const itemLabel = (item: Pick<InventoryItem, "code" | "name">) => `${item.code} — ${item.name}`;

export const isBlankLine = (line: LineRow) => !line.itemId && !(line.itemText ?? "").trim() && !line.qty.trim() && !line.notes.trim();

/** Resolves typed or pasted text to one item by full label, code, or an unambiguous name. */
export function findItem<T extends ItemRef>(items: T[], text: string): T | undefined {
  const wanted = text.trim().toLowerCase();
  if (!wanted) return undefined;
  const byLabel = items.find((item) => itemLabel(item).toLowerCase() === wanted);
  if (byLabel) return byLabel;
  const byCode = items.find((item) => item.code.toLowerCase() === wanted);
  if (byCode) return byCode;
  const byName = items.filter((item) => item.name.toLowerCase() === wanted);
  return byName.length === 1 ? byName[0] : undefined;
}

const NUMBER = /^\d+(?:\.\d+)?$/;

/** Reads "item<TAB>qty[<TAB>uom]" rows copied from Excel, or "item, qty [uom]" lines. */
export function parsePastedLines<T extends ItemRef>(text: string, items: T[], uoms: Pick<Lookup, "id" | "code">[]): { rows: LineRow[]; unmatched: string[] } {
  const rows: LineRow[] = [];
  const unmatched: string[] = [];
  const uomByCode = new Map(uoms.map((uom) => [uom.code.toLowerCase(), uom]));

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    let name = line;
    let qtyText: string | undefined;
    let uomText: string | undefined;

    if (line.includes("\t")) {
      const cells = line.split("\t").map((cell) => cell.trim()).filter(Boolean);
      name = cells[0] ?? "";
      qtyText = cells.slice(1).find((cell) => NUMBER.test(cell));
      uomText = cells.slice(1).find((cell) => !NUMBER.test(cell));
    } else {
      const withUom = line.match(/^(.*?)[\s,;:|]+(\d+(?:\.\d+)?)\s*([A-Za-z][\w./-]*)$/);
      const plain = line.match(/^(.*?)[\s,;:|]+(\d+(?:\.\d+)?)$/);
      if (withUom && uomByCode.has(withUom[3].toLowerCase())) {
        [, name, qtyText, uomText] = withUom;
      } else if (plain) {
        [, name, qtyText] = plain;
      }
    }

    const item = findItem(items, name);
    const qty = qtyText ? Number(qtyText) : 0;
    if (!item) { unmatched.push(`${raw.trim()} (item not found)`); continue; }
    if (!(qty > 0)) { unmatched.push(`${raw.trim()} (no quantity)`); continue; }
    const uom = uomText ? uomByCode.get(uomText.toLowerCase()) : undefined;
    rows.push({ itemId: item.id, qty: String(qty), uomId: uom?.id ?? item.baseUomId ?? "", notes: "" });
  }
  return { rows, unmatched };
}

export function duplicateItemIds(lines: LineRow[]): Set<string> {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const line of lines) {
    if (!line.itemId) continue;
    if (seen.has(line.itemId)) repeated.add(line.itemId);
    seen.add(line.itemId);
  }
  return repeated;
}

/** Row-numbered messages for rows that are half filled in; fully blank rows are ignored. */
export function lineProblems(lines: LineRow[]): string[] {
  const problems: string[] = [];
  lines.forEach((line, index) => {
    if (isBlankLine(line)) return;
    const row = index + 1;
    const hasQty = Number(line.qty) > 0;
    if (!line.itemId && (line.itemText ?? "").trim()) problems.push(`Row ${row}: "${line.itemText!.trim()}" is not in the item master. Pick an item from the list.`);
    else if (!line.itemId) problems.push(`Row ${row}: choose an item.`);
    else if (!hasQty) problems.push(`Row ${row}: enter a quantity greater than zero.`);
  });
  return problems;
}
