import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { api, ApiError, type InventoryItem, type Lookup, type MaterialRequirement, type Project, type Warehouse } from "../api/client";
import { duplicateItemIds, emptyLine, findItem, isBlankLine, itemLabel, lineProblems, parsePastedLines, type LineRow } from "../lib/materialLines";

type Draft = { warehouseId: string; destinationAddress: string; priority: string; requiredDate: string; notes: string; lines: LineRow[] };

const STARTER_ROWS = 5;
const starterLines = () => Array.from({ length: STARTER_ROWS }, emptyLine);

type Props = {
  project: Project;
  asDraft: boolean;
  warehouses: Warehouse[];
  items: InventoryItem[];
  uoms: Lookup[];
  onClose: () => void;
  onSaved: (saved: MaterialRequirement) => void;
};

export default function AddMaterialsModal(props: Props) {
  const draftKey = `erp_planning_draft_${props.project.id}`;
  const siteWarehouses = props.warehouses.filter((w) => w.warehouseType === "SITE_STORE" && w.projectId === props.project.id);
  const candidateWarehouses = siteWarehouses.length > 0 ? siteWarehouses : props.warehouses;
  const projectSite = props.project.siteAddress ?? "";
  const itemById = useMemo(() => new Map(props.items.map((item) => [item.id, item])), [props.items]);

  function readDraft(): Draft | null {
    try {
      const raw = localStorage.getItem(draftKey);
      return raw ? (JSON.parse(raw) as Draft) : null;
    } catch {
      return null;
    }
  }

  const [warehouseId, setWarehouseId] = useState(() => readDraft()?.warehouseId ?? "");
  const [destinationAddress, setDestinationAddress] = useState(() => readDraft()?.destinationAddress ?? (projectSite || siteWarehouses[0]?.name || ""));
  const [priority, setPriority] = useState(() => readDraft()?.priority ?? "MEDIUM");
  const [requiredDate, setRequiredDate] = useState(() => readDraft()?.requiredDate ?? "");
  const [notes, setNotes] = useState(() => readDraft()?.notes ?? "");
  const [lines, setLines] = useState<LineRow[]>(() => {
    const saved = readDraft()?.lines;
    return saved && saved.length ? saved : starterLines();
  });
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [hasDraft] = useState(() => readDraft() !== null);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [pasteResult, setPasteResult] = useState<{ added: number; unmatched: string[] } | null>(null);
  const itemInputs = useRef<(HTMLInputElement | null)[]>([]);
  const pendingFocus = useRef<number | null>(null);

  // Auto-save so the draft survives closing the modal / navigating away and coming back.
  useEffect(() => {
    const draft: Draft = { warehouseId, destinationAddress, priority, requiredDate, notes, lines };
    try {
      localStorage.setItem(draftKey, JSON.stringify(draft));
    } catch {
      // ignore storage quota errors
    }
  }, [draftKey, warehouseId, destinationAddress, priority, requiredDate, notes, lines]);

  useEffect(() => {
    if (pendingFocus.current == null) return;
    itemInputs.current[pendingFocus.current]?.focus();
    pendingFocus.current = null;
  }, [lines.length]);

  const duplicates = useMemo(() => duplicateItemIds(lines), [lines]);
  const readyCount = lines.filter((l) => l.itemId && Number(l.qty) > 0).length;
  const incompleteCount = lines.filter((l) => !isBlankLine(l) && !(l.itemId && Number(l.qty) > 0)).length;

  function linkWarehouse(id: string) {
    setWarehouseId(id);
    const w = candidateWarehouses.find((cw) => cw.id === id);
    if (w) setDestinationAddress(w.address ? `${w.name} — ${w.address}` : w.name);
  }

  const patchLine = (i: number, patch: Partial<LineRow>) => setLines((ls) => ls.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));

  function chooseItem(i: number, item: InventoryItem) {
    setLines((ls) => ls.map((l, idx) => (idx === i ? { ...l, itemId: item.id, itemText: undefined, uomId: l.uomId || item.baseUomId || "" } : l)));
  }

  // Picking from the suggestion list matches the full label; codes and names resolve when the field is left.
  function typeItem(i: number, text: string) {
    const exact = props.items.find((item) => itemLabel(item).toLowerCase() === text.trim().toLowerCase());
    if (exact) chooseItem(i, exact);
    else patchLine(i, { itemId: "", itemText: text });
  }

  function leaveItem(i: number) {
    const line = lines[i];
    if (line.itemId || !(line.itemText ?? "").trim()) return;
    const match = findItem(props.items, line.itemText ?? "");
    if (match) chooseItem(i, match);
  }

  function addRows(count: number) {
    pendingFocus.current = lines.length;
    setLines((ls) => [...ls, ...Array.from({ length: count }, emptyLine)]);
  }

  function duplicateRow(i: number) {
    pendingFocus.current = i + 1;
    setLines((ls) => [...ls.slice(0, i + 1), { ...ls[i] }, ...ls.slice(i + 1)]);
  }

  function removeRow(i: number) {
    setLines((ls) => (ls.length === 1 ? [emptyLine()] : ls.filter((_, idx) => idx !== i)));
  }

  function removeEmptyRows() {
    setLines((ls) => {
      const kept = ls.filter((l) => !isBlankLine(l));
      return kept.length ? kept : [emptyLine()];
    });
  }

  function qtyKeyDown(i: number, e: KeyboardEvent<HTMLInputElement>) {
    if (e.key !== "Enter") return;
    e.preventDefault();
    if (i === lines.length - 1) addRows(1);
    else itemInputs.current[i + 1]?.focus();
  }

  function addPasted() {
    const { rows, unmatched } = parsePastedLines(pasteText, props.items, props.uoms);
    if (rows.length) setLines((ls) => [...ls.filter((l) => !isBlankLine(l)), ...rows, emptyLine()]);
    setPasteResult({ added: rows.length, unmatched });
    if (rows.length && unmatched.length === 0) { setPasteText(""); setPasteOpen(false); }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const problems = lineProblems(lines);
    if (problems.length) { setErrors(problems); return; }
    const valid = lines.filter((l) => l.itemId && Number(l.qty) > 0);
    if (!valid.length) { setErrors(["Add at least one material with a quantity."]); return; }
    if (!destinationAddress.trim()) { setErrors(["Enter the destination: a site address or a warehouse name."]); return; }
    setErrors([]);
    setSaving(true);
    try {
      const saved = await api.createMaterialRequirement({
        projectId: props.project.id,
        asDraft: props.asDraft,
        warehouseId: warehouseId || undefined,
        destinationAddress: destinationAddress.trim(),
        priority,
        requiredDate: requiredDate || undefined,
        notes: notes || undefined,
        lines: valid.map((l) => ({ itemId: l.itemId, qty: Number(l.qty), uomId: l.uomId || undefined, notes: l.notes || undefined }))
      });
      localStorage.removeItem(draftKey);
      props.onSaved(saved);
    } catch (err) {
      setErrors([err instanceof ApiError ? err.message : "Unable to create the materials estimate."]);
    } finally {
      setSaving(false);
    }
  }

  const datalistId = `material-items-${props.project.id}`;

  return (
    <div className="modal-overlay">
      <form className="modal modal-wide" onSubmit={submit}>
        <div className="modal-head">
          <h3>Add Materials · {props.project.name}</h3>
          <button type="button" className="icon-btn" aria-label="Close" onClick={props.onClose}>✕</button>
        </div>
        <div className="modal-body">
          {errors.length > 0 && (
            <div className="form-error" role="alert">
              {errors.length === 1 ? errors[0] : (
                <>
                  <strong>Fix these rows before saving:</strong>
                  <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>{errors.slice(0, 8).map((message) => <li key={message}>{message}</li>)}</ul>
                  {errors.length > 8 && <div>…and {errors.length - 8} more.</div>}
                </>
              )}
            </div>
          )}
          {hasDraft && errors.length === 0 && (
            <div className="draft-note"><span className="dot" />Resumed your unsaved draft. It's saved automatically as you type.</div>
          )}

          <div className="field">
            <label>Destination (site address) *</label>
            <input value={destinationAddress} onChange={(e) => setDestinationAddress(e.target.value)} required placeholder="Type the site address, or link a warehouse below to auto-fill" />
            {projectSite && destinationAddress !== projectSite && (
              <button type="button" className="btn-link" style={{ alignSelf: "flex-start" }} onClick={() => { setDestinationAddress(projectSite); setWarehouseId(""); }}>Use the project's site address</button>
            )}
            {!projectSite && <span className="muted" style={{ fontSize: 12 }}>Tip: save the construction site address on the project so every estimate starts with it.</span>}
          </div>
          <div className="row3">
            <div className="field">
              <label>Link to warehouse (optional)</label>
              <select value={warehouseId} onChange={(e) => linkWarehouse(e.target.value)}>
                <option value="">Not linked, address only</option>
                {candidateWarehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            </div>
            <div className="field">
              <label>Priority</label>
              <select value={priority} onChange={(e) => setPriority(e.target.value)}>
                <option value="LOW">Low</option>
                <option value="MEDIUM">Medium</option>
                <option value="HIGH">High</option>
                <option value="URGENT">Urgent</option>
              </select>
            </div>
            <div className="field">
              <label>Required date</label>
              <input type="date" value={requiredDate} onChange={(e) => setRequiredDate(e.target.value)} />
            </div>
          </div>
          <div className="field">
            <label>Notes</label>
            <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional context for Inventory" />
          </div>

          <div className="lines-toolbar">
            <strong>Materials (from item master)</strong>
            <span className="muted lines-summary" aria-live="polite">
              {lines.length} row{lines.length === 1 ? "" : "s"} · {readyCount} ready
              {incompleteCount > 0 && <> · <span className="text-warn">{incompleteCount} need attention</span></>}
              {duplicates.size > 0 && <> · <span className="text-warn">{duplicates.size} repeated item{duplicates.size === 1 ? "" : "s"}</span></>}
            </span>
            <span style={{ flex: 1 }} />
            <button type="button" className="btn btn-sm" onClick={() => { setPasteOpen((open) => !open); setPasteResult(null); }} aria-expanded={pasteOpen}>Paste list</button>
            <button type="button" className="btn btn-sm" onClick={() => addRows(5)}>+ 5 rows</button>
            <button type="button" className="btn btn-sm" onClick={removeEmptyRows}>Remove empty rows</button>
          </div>
          {!pasteOpen && pasteResult && pasteResult.added > 0 && <div className="draft-note" style={{ marginTop: 8 }}><span className="dot" />{pasteResult.added} material{pasteResult.added === 1 ? "" : "s"} added from your pasted list.</div>}

          {pasteOpen && (
            <div className="paste-panel">
              <label htmlFor="paste-lines" style={{ fontSize: 13, fontWeight: 600 }}>Paste a list from Excel or a document</label>
              <div className="muted" style={{ fontSize: 12, margin: "2px 0 6px" }}>One material per line: item code or name, then the quantity, then an optional unit. For example <code>STK-CEM-001 [tab] 40</code> or <code>Cement OPC 53, 40 BAG</code>.</div>
              <textarea id="paste-lines" rows={5} value={pasteText} onChange={(e) => setPasteText(e.target.value)} placeholder={"STK-CEM-001\t40\nSTK-PIPE-001\t25\tNOS"} />
              <div className="paste-actions">
                <button type="button" className="btn btn-sm primary" onClick={addPasted} disabled={!pasteText.trim()}>Add to list</button>
                <button type="button" className="btn btn-sm" onClick={() => { setPasteOpen(false); setPasteResult(null); }}>Close</button>
                {pasteResult && <span className="muted" style={{ fontSize: 13 }}>{pasteResult.added} added{pasteResult.unmatched.length > 0 ? `, ${pasteResult.unmatched.length} not added` : ""}.</span>}
              </div>
              {pasteResult && pasteResult.unmatched.length > 0 && (
                <div className="sheet-unmatched" style={{ marginTop: 8 }}>
                  These lines were not added. Check the item code or name and try again:
                  <ul>{pasteResult.unmatched.map((line) => <li key={line}>{line}</li>)}</ul>
                </div>
              )}
            </div>
          )}

          <datalist id={datalistId}>
            {props.items.map((item) => <option key={item.id} value={itemLabel(item)} />)}
          </datalist>
          <div className="lines-editor large" role="region" aria-label="Material line items" tabIndex={0}>
            <div className="lines-editor-head">
              <span>#</span>
              <span>Item (type a code or name)</span>
              <span>Qty</span>
              <span>UOM</span>
              <span>Note</span>
              <span></span>
            </div>
            <div className="lines-editor-body">
              {lines.map((l, i) => {
                const selected = l.itemId ? itemById.get(l.itemId) : undefined;
                const repeated = !!l.itemId && duplicates.has(l.itemId);
                const attention = !isBlankLine(l) && !(l.itemId && Number(l.qty) > 0);
                return (
                  <div key={i} className={`lines-editor-row${repeated ? " is-duplicate" : ""}${attention ? " needs-attention" : ""}`}>
                    <span className="lines-editor-index">{i + 1}</span>
                    <input
                      ref={(el) => { itemInputs.current[i] = el; }}
                      list={datalistId}
                      aria-label={`Row ${i + 1} item`}
                      placeholder="Start typing to search…"
                      value={l.itemText ?? (selected ? itemLabel(selected) : "")}
                      onChange={(e) => typeItem(i, e.target.value)}
                      onBlur={() => leaveItem(i)}
                      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); leaveItem(i); (e.currentTarget.closest(".lines-editor-row")?.querySelector("input[type=number]") as HTMLInputElement | null)?.focus(); } }}
                    />
                    <input aria-label={`Row ${i + 1} quantity`} placeholder="Qty" type="number" inputMode="decimal" min="0" step="any" value={l.qty} onChange={(e) => patchLine(i, { qty: e.target.value })} onKeyDown={(e) => qtyKeyDown(i, e)} />
                    <select aria-label={`Row ${i + 1} unit`} value={l.uomId} onChange={(e) => patchLine(i, { uomId: e.target.value })}>
                      <option value="">UOM</option>
                      {props.uoms.map((u) => <option key={u.id} value={u.id}>{u.code}</option>)}
                    </select>
                    <input aria-label={`Row ${i + 1} note`} placeholder="Optional" value={l.notes} onChange={(e) => patchLine(i, { notes: e.target.value })} />
                    <span className="lines-editor-actions">
                      <button type="button" className="icon-btn" onClick={() => duplicateRow(i)} title="Duplicate row" aria-label={`Duplicate row ${i + 1}`}>⧉</button>
                      <button type="button" className="icon-btn" onClick={() => removeRow(i)} title="Remove row" aria-label={`Remove row ${i + 1}`}>✕</button>
                    </span>
                    {repeated && <span className="lines-editor-flag">This item is already on another row.</span>}
                  </div>
                );
              })}
            </div>
            <div className="lines-editor-foot">
              <span className="muted" style={{ fontSize: 12 }}>Tip: press Enter in the quantity box to start the next row.</span>
              <button type="button" className="btn btn-sm btn-dashed" onClick={() => addRows(1)}>+ Add another material</button>
            </div>
          </div>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn" onClick={props.onClose}>Cancel</button>
          <button className="btn primary" disabled={saving}>{saving ? <span className="spinner" /> : props.asDraft ? "Save to estimate" : "Send to Supply Chain"}</button>
        </div>
      </form>
    </div>
  );
}
