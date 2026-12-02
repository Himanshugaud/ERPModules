import { useEffect, useState, type FormEvent } from "react";
import { api, ApiError, type InventoryDocument, type InventoryItem, type Project, type Uom, type Warehouse } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import AttachmentsPanel from "../components/AttachmentsPanel";
import { confirmAction, formatDate, formatDateTime } from "../lib/ui";

export default function Shipment() {
  const { user } = useAuth();
  const canDispatch = (user?.permissions ?? []).includes("transfer.dispatch");
  const canReceive = (user?.permissions ?? []).includes("transfer.receive");
  const [transfers, setTransfers] = useState<InventoryDocument[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [uoms, setUoms] = useState<Uom[]>([]);
  const [dispatching, setDispatching] = useState<InventoryDocument | null>(null);
  const [docsFor, setDocsFor] = useState<InventoryDocument | null>(null);
  const [tab, setTab] = useState<"APPROVED" | "DISPATCHED" | "RECEIVED">("APPROVED");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const warehouseName = (id?: string) => (id ? warehouses.find((w) => w.id === id)?.name ?? "—" : "—");

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const res = await api.stockTransfers({ pageSize: 100 });
      setTransfers(res.data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Unable to load shipments.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    api.warehouses().then(setWarehouses).catch(() => setWarehouses([]));
    api.projects({ pageSize: 200 }).then((r) => setProjects(r.data)).catch(() => setProjects([]));
    api.allItems().then((r) => setItems(r.data)).catch(() => setItems([]));
    api.uoms().then(setUoms).catch(() => setUoms([]));
    load();
  }, []);

  const filtered = transfers.filter((t) => t.status === tab);
  const projectName = (id?: string) => (id ? projects.find((p) => p.id === id)?.name ?? "—" : "—");

  async function receive(t: InventoryDocument) {
    if (!confirmAction(`Confirm that ${t.number} has been delivered to site? This cannot be undone.`)) return;
    setBusyId(t.id);
    setError(null);
    try {
      await api.receiveStockTransfer(t.id);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Unable to confirm receipt.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Transport &amp; Shipment</h1>
          <div className="page-sub">Shipments arranged by Supply Chain wait here for a vehicle. Enter the vehicle and driver details, dispatch to site, then confirm delivery.</div>
        </div>
        <div className="head-actions">
          <div className="tabs">
            <span className={`tab ${tab === "APPROVED" ? "active" : ""}`} style={{ cursor: "pointer" }} onClick={() => setTab("APPROVED")}>Awaiting Transport</span>
            <span className={`tab ${tab === "DISPATCHED" ? "active" : ""}`} style={{ cursor: "pointer" }} onClick={() => setTab("DISPATCHED")}>In Transit</span>
            <span className={`tab ${tab === "RECEIVED" ? "active" : ""}`} style={{ cursor: "pointer" }} onClick={() => setTab("RECEIVED")}>Delivered</span>
          </div>
        </div>
      </div>

      {error && <div className="form-error" style={{ marginBottom: 12 }}>{error}</div>}

      <div className="table-wrap" tabIndex={0} role="region" aria-label="Shipments">
        <table>
          <thead>
            <tr><th>Transfer #</th><th>Project</th><th>From</th><th>To (Destination)</th><th>Vehicle &amp; driver</th><th>Lines</th><th>Created</th><th>Status</th><th></th></tr>
          </thead>
          <tbody>
            {loading ? (
              [...Array(3)].map((_, i) => (
                <tr key={i}>{[...Array(9)].map((__, j) => <td key={j}><div className="skeleton" style={{ height: 14, width: j === 0 ? 120 : 90 }} /></td>)}</tr>
              ))
            ) : filtered.length === 0 ? (
              <tr><td colSpan={9}><div className="empty">Nothing here right now.</div></td></tr>
            ) : (
              filtered.map((t) => (
                <tr key={t.id}>
                  <td>{t.number}</td>
                  <td>{projectName(t.projectId)}</td>
                  <td>{t.warehouseId ? warehouseName(t.warehouseId) : (t.sourceAddress || "—")}</td>
                  <td>{warehouseName(t.toWarehouseId)}</td>
                  <td>
                    {t.vehicleNumber ? (
                      <>
                        <div className="cell-title">{t.vehicleNumber}{t.vehicleType ? ` · ${t.vehicleType}` : ""}</div>
                        <div className="cell-code">{t.driverName}{t.driverPhone ? ` · ${t.driverPhone}` : ""}{t.transporterName ? ` · ${t.transporterName}` : ""}</div>
                        {t.expectedDeliveryDate && <div className="cell-code">ETA {formatDate(t.expectedDeliveryDate)}</div>}
                      </>
                    ) : "—"}
                  </td>
                  <td>{t.lineCount} item{t.lineCount === 1 ? "" : "s"}</td>
                  <td style={{ whiteSpace: "nowrap" }}>{formatDateTime(t.createdAt)}</td>
                  <td>
                    <span className={`badge ${t.status === "APPROVED" ? "blue" : t.status === "DISPATCHED" ? "amber" : t.status === "RECEIVED" ? "green" : "gray"}`}>{t.status === "APPROVED" ? "AWAITING TRANSPORT" : t.status}</span>
                    {t.dispatchedAt && <div className="cell-code">Dispatched {formatDateTime(t.dispatchedAt)}</div>}
                    {t.receivedAt && <div className="cell-code">Delivered {formatDateTime(t.receivedAt)}</div>}
                  </td>
                  <td>
                    <div className="row-actions">
                      {t.status === "APPROVED" && canDispatch && (
                        <button className="btn btn-sm primary" onClick={() => setDispatching(t)}>Arrange &amp; Dispatch</button>
                      )}
                      {t.status === "DISPATCHED" && canReceive && (
                        <button className="btn btn-sm primary" disabled={busyId === t.id} onClick={() => receive(t)}>Confirm Delivery</button>
                      )}
                      {t.projectId && <button className="btn btn-sm" onClick={() => setDocsFor(t)}>📎 Documents</button>}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {dispatching && (
        <DispatchModal
          transfer={dispatching}
          destination={warehouseName(dispatching.toWarehouseId)}
          projectName={projectName(dispatching.projectId)}
          items={items}
          uoms={uoms}
          onClose={() => setDispatching(null)}
          onDispatched={async () => { setDispatching(null); await load(); }}
        />
      )}

      {docsFor?.projectId && (
        <div className="modal-overlay">
          <div className="modal" style={{ maxWidth: 640 }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div><h3>Transport documents</h3><div className="muted" style={{ fontSize: 13 }}>{docsFor.number} · {projectName(docsFor.projectId)}</div></div>
              <button className="icon-btn" onClick={() => setDocsFor(null)}>✕</button>
            </div>
            <div className="modal-body">
              <div className="muted" style={{ fontSize: 12, marginBottom: 8 }}>Upload the LR copy, e-way bill or delivery challan so they are stored with the project.</div>
              <AttachmentsPanel projectId={docsFor.projectId} defaultCategory="TRANSPORT" />
            </div>
            <div className="modal-foot"><button className="btn" onClick={() => setDocsFor(null)}>Close</button></div>
          </div>
        </div>
      )}
    </>
  );
}

function DispatchModal(props: { transfer: InventoryDocument; destination: string; projectName: string; items: InventoryItem[]; uoms: Uom[]; onClose: () => void; onDispatched: () => void }) {
  const itemMap = new Map(props.items.map((item) => [item.id, item]));
  const uomMap = new Map(props.uoms.map((uom) => [uom.id, uom]));
  const lines = (props.transfer.lines ?? []).map((line) => {
    const item = itemMap.get(line.itemId);
    return { ...line, code: item?.code ?? "", name: item?.name ?? "Item no longer available", uom: uomMap.get(line.uomId ?? item?.baseUomId ?? "")?.code ?? "" };
  });
  const totals = new Map<string, number>();
  for (const line of lines) totals.set(line.uom || "units", (totals.get(line.uom || "units") ?? 0) + Number(line.qty));
  const [form, setForm] = useState<Record<string, string>>({
    transporterName: "", vehicleNumber: "", vehicleType: "", driverName: "", driverPhone: "", expectedDeliveryDate: "", dispatchNotes: ""
  });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!form.vehicleNumber.trim() || !form.driverName.trim()) { setError("Vehicle number and driver name are required."); return; }
    if (!confirmAction(`Dispatch ${props.transfer.number} on vehicle ${form.vehicleNumber.trim()}? It will move to In Transit and cannot be changed.`)) return;
    setSaving(true);
    try {
      await api.dispatchStockTransfer(props.transfer.id, {
        transporterName: form.transporterName.trim() || undefined,
        vehicleNumber: form.vehicleNumber.trim(),
        vehicleType: form.vehicleType || undefined,
        driverName: form.driverName.trim(),
        driverPhone: form.driverPhone.trim() || undefined,
        expectedDeliveryDate: form.expectedDeliveryDate || undefined,
        dispatchNotes: form.dispatchNotes.trim() || undefined
      });
      props.onDispatched();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Unable to dispatch the shipment.");
      setSaving(false);
    }
  }

  return (
    <div className="modal-overlay">
      <form className="modal" style={{ maxWidth: 760 }} onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <div className="modal-head">
          <div><h3>Arrange transport &amp; dispatch</h3><div className="muted" style={{ fontSize: 13 }}>{props.transfer.number} → {props.destination}{props.projectName !== "—" ? ` · ${props.projectName}` : ""}</div></div>
          <button type="button" className="icon-btn" onClick={props.onClose}>✕</button>
        </div>
        <div className="modal-body">
          {error && <div className="form-error">{error}</div>}
          <div className="load-list">
            <div className="load-list-head">
              <strong>Items to load</strong>
              <span className="muted" style={{ fontSize: 13 }}>{lines.length} item{lines.length === 1 ? "" : "s"}{totals.size > 0 ? ` · ${[...totals].map(([unit, qty]) => `${Number(qty.toFixed(2))} ${unit}`).join(", ")}` : ""}</span>
            </div>
            {lines.length === 0 ? (
              <div className="muted" style={{ padding: "8px 12px", fontSize: 13 }}>Item details are not available for this shipment.</div>
            ) : (
              <div className="table-wrap" tabIndex={0} role="region" aria-label="Items to load" style={{ boxShadow: "none" }}>
                <table>
                  <thead><tr><th>#</th><th>Item</th><th style={{ textAlign: "right" }}>Qty</th><th>Unit</th></tr></thead>
                  <tbody>
                    {lines.map((line, index) => (
                      <tr key={index}>
                        <td>{index + 1}</td>
                        <td><div className="cell-title">{line.name}</div>{line.code && <div className="cell-code">{line.code}</div>}</td>
                        <td style={{ textAlign: "right" }}>{Number(line.qty)}</td>
                        <td>{line.uom || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          <div className="row2">
            <div className="field"><label>Vehicle number *</label><input value={form.vehicleNumber} onChange={(e) => set("vehicleNumber", e.target.value)} required maxLength={30} placeholder="e.g. MH12AB1234" /></div>
            <div className="field"><label>Vehicle type</label>
              <select value={form.vehicleType} onChange={(e) => set("vehicleType", e.target.value)}>
                <option value="">—</option>
                {["Mini truck", "Truck", "Trailer", "Tipper", "Container", "Tanker", "Other"].map((v) => <option key={v} value={v}>{v}</option>)}
              </select></div>
          </div>
          <div className="row2">
            <div className="field"><label>Driver name *</label><input value={form.driverName} onChange={(e) => set("driverName", e.target.value)} required maxLength={150} /></div>
            <div className="field"><label>Driver phone</label><input value={form.driverPhone} onChange={(e) => set("driverPhone", e.target.value)} maxLength={30} inputMode="tel" /></div>
          </div>
          <div className="row2">
            <div className="field"><label>Transporter / company</label><input value={form.transporterName} onChange={(e) => set("transporterName", e.target.value)} maxLength={150} /></div>
            <div className="field"><label>Expected delivery</label><input type="date" value={form.expectedDeliveryDate} onChange={(e) => set("expectedDeliveryDate", e.target.value)} /></div>
          </div>
          <div className="field"><label>Notes</label><textarea rows={2} value={form.dispatchNotes} onChange={(e) => set("dispatchNotes", e.target.value)} maxLength={500} placeholder="LR no., e-way bill no., loading instructions…" /></div>
          <div className="load-docs">
            <strong>Transport documents</strong>
            {props.transfer.projectId ? (
              <>
                <div className="muted" style={{ fontSize: 12, margin: "2px 0 8px" }}>Upload the LR copy, e-way bill or challan. Files upload straight away and are stored with the project.</div>
                <AttachmentsPanel projectId={props.transfer.projectId} defaultCategory="TRANSPORT" />
              </>
            ) : (
              <div className="muted" style={{ fontSize: 13, marginTop: 4 }}>This shipment is not linked to a project, so documents cannot be stored with it.</div>
            )}
          </div>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn" onClick={props.onClose}>Cancel</button>
          <button className="btn primary" disabled={saving}>{saving ? <span className="spinner" /> : "Dispatch to site"}</button>
        </div>
      </form>
    </div>
  );
}
