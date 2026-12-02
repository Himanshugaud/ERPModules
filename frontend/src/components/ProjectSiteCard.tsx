import { useId, useState, type FormEvent } from "react";
import { api, ApiError, type Project } from "../api/client";
import { useAuth } from "../auth/AuthContext";

export type SiteValues = { siteAddress: string; pocName: string; pocPhone: string; pocEmail: string };

export const emptySite: SiteValues = { siteAddress: "", pocName: "", pocPhone: "", pocEmail: "" };

export function siteOf(project: Pick<Project, "siteAddress" | "sitePocName" | "sitePocPhone" | "sitePocEmail">): SiteValues {
  return {
    siteAddress: project.siteAddress ?? "",
    pocName: project.sitePocName ?? "",
    pocPhone: project.sitePocPhone ?? "",
    pocEmail: project.sitePocEmail ?? ""
  };
}

export function sitePayload(site: SiteValues) {
  return {
    siteAddress: site.siteAddress.trim() || undefined,
    sitePocName: site.pocName.trim() || undefined,
    sitePocPhone: site.pocPhone.trim() || undefined,
    sitePocEmail: site.pocEmail.trim() || undefined
  };
}

export function SiteFields({ value, onChange }: { value: SiteValues; onChange: (next: SiteValues) => void }) {
  const set = (key: keyof SiteValues, text: string) => onChange({ ...value, [key]: text });
  const id = useId();
  return (
    <>
      <div className="field">
        <label htmlFor={`${id}-address`}>Construction site / destination address</label>
        <textarea id={`${id}-address`} rows={2} value={value.siteAddress} maxLength={500} onChange={(e) => set("siteAddress", e.target.value)} placeholder="Where materials should be delivered" />
      </div>
      <div className="row2">
        <div className="field">
          <label htmlFor={`${id}-poc`}>Site contact (POC) name</label>
          <input id={`${id}-poc`} value={value.pocName} maxLength={150} onChange={(e) => set("pocName", e.target.value)} placeholder="Person to call at the site" />
        </div>
        <div className="field">
          <label htmlFor={`${id}-phone`}>Contact phone</label>
          <input id={`${id}-phone`} value={value.pocPhone} maxLength={30} inputMode="tel" onChange={(e) => set("pocPhone", e.target.value)} />
        </div>
      </div>
      <div className="field">
        <label htmlFor={`${id}-email`}>Contact email</label>
        <input id={`${id}-email`} type="email" value={value.pocEmail} maxLength={254} onChange={(e) => set("pocEmail", e.target.value)} />
      </div>
    </>
  );
}

function SiteModal({ project, onClose, onSaved }: { project: Project; onClose: () => void; onSaved: (project: Project) => void }) {
  const [site, setSite] = useState<SiteValues>(() => siteOf(project));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      onSaved(await api.updateProjectSite(project.id, sitePayload(site)));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Unable to save the site details.");
      setSaving(false);
    }
  }

  return (
    <div className="modal-overlay">
      <form className="modal" onSubmit={submit} style={{ maxWidth: 560 }}>
        <div className="modal-head">
          <h3>Site address &amp; contact</h3>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>✕</button>
        </div>
        <div className="modal-body">
          {error && <div className="form-error">{error}</div>}
          <SiteFields value={site} onChange={setSite} />
        </div>
        <div className="modal-foot">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={saving}>{saving ? <span className="spinner" /> : "Save site details"}</button>
        </div>
      </form>
    </div>
  );
}

/** The project's delivery site and contact, editable by project editors and planners. */
export default function ProjectSiteCard({ project, onSaved, note }: { project: Project; onSaved: (project: Project) => void; note?: string }) {
  const { user } = useAuth();
  const perms = user?.permissions ?? [];
  const canEdit = perms.includes("project.update") || perms.includes("plan.manage");
  const [editing, setEditing] = useState(false);
  const site = siteOf(project);
  const missing = !site.siteAddress;

  return (
    <div className="card card-pad site-card" style={{ marginBottom: 14 }}>
      <div className="site-card-head">
        <strong>Construction site &amp; contact</strong>
        {canEdit && <button type="button" className="btn btn-sm" onClick={() => setEditing(true)}>{missing ? "Add site details" : "Edit"}</button>}
      </div>
      <div className="meta-grid" style={{ marginTop: 10 }}>
        <div className="meta-item" style={{ gridColumn: "1 / -1" }}>
          <div className="meta-label">Destination address</div>
          <div className="meta-value">{site.siteAddress || <span className="muted">Not set. Materials need a destination before they can be shipped.</span>}</div>
        </div>
        <div className="meta-item"><div className="meta-label">Contact (POC)</div><div className="meta-value">{site.pocName || "—"}</div></div>
        <div className="meta-item"><div className="meta-label">Phone</div><div className="meta-value">{site.pocPhone || "—"}</div></div>
        <div className="meta-item"><div className="meta-label">Email</div><div className="meta-value">{site.pocEmail || "—"}</div></div>
      </div>
      {note && <div className="muted" style={{ fontSize: 12, marginTop: 10 }}>{note}</div>}
      {editing && <SiteModal project={project} onClose={() => setEditing(false)} onSaved={(updated) => { setEditing(false); onSaved(updated); }} />}
    </div>
  );
}
