import { useEffect, useRef, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { api, ApiError, type Lookup, type Client, type Project } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import AttachmentsPanel, { uploadableCategories } from "../components/AttachmentsPanel";
import RequirementFiles from "../components/RequirementFiles";
import { SiteFields, sitePayload, type SiteValues } from "../components/ProjectSiteCard";
import { confirmAction, formatDate, formatDateTime } from "../lib/ui";

// Moves the draft's documents into the new project's "Requirement Attachments" folder.
async function adoptDraftFiles(projectId: string, draftId: string): Promise<void> {
  try {
    await api.adoptDraftAttachments(projectId, draftId);
  } catch {
    window.alert("The project was created, but its requirement documents could not be moved across. Open the requirement again to retry.");
  }
}

async function discardDraftFiles(draftId: string): Promise<void> {
  try {
    const files = await api.draftAttachments(draftId);
    await Promise.all(files.map((f) => api.deleteAttachment(f.id)));
  } catch {
    // best effort
  }
}

interface Requirement {
  id: string;
  title: string;
  clientId: string;
  clientName: string;
  description: string;
  priority: string; // LOW | MEDIUM | HIGH | CRITICAL
  budget: string;
  targetDate: string;
  status: "NEW" | "CONVERTED";
  projectId?: string;
  projectStatusCode?: string;
  projectStatusName?: string;
  isProjectRecord?: boolean;
  siteAddress?: string;
  pocName?: string;
  pocPhone?: string;
  pocEmail?: string;
  createdAt: string;
}

function storageKey(orgId?: string) {
  return `erp_requirements_${orgId ?? "default"}`;
}
function loadReqs(orgId?: string): Requirement[] {
  try {
    const raw = localStorage.getItem(storageKey(orgId));
    return raw ? (JSON.parse(raw) as Requirement[]) : [];
  } catch {
    return [];
  }
}
function saveReqs(orgId: string | undefined, reqs: Requirement[]) {
  localStorage.setItem(storageKey(orgId), JSON.stringify(reqs));
}

function mergeProjectRequirements(reqs: Requirement[], projects: Project[], statuses: Lookup[], priorities: Lookup[], clients: Client[]): Requirement[] {
  const projectById = new Map(projects.map((project) => [project.id, project]));
  const statusById = new Map(statuses.map((status) => [status.id, status]));
  const priorityById = new Map(priorities.map((priority) => [priority.id, priority]));
  const clientById = new Map(clients.map((client) => [client.id, client]));
  const localRows = reqs.map((requirement) => {
    const project = requirement.projectId ? projectById.get(requirement.projectId) : undefined;
    const projectStatus = project?.statusId ? statusById.get(project.statusId) : undefined;
    return project ? {
      ...requirement,
      projectStatusCode: projectStatus?.code,
      projectStatusName: projectStatus?.name
    } : requirement;
  });
  const localProjectIds = new Set(reqs.map((requirement) => requirement.projectId).filter(Boolean));
  const savedProjects = projects.filter((project) => !localProjectIds.has(project.id)).map((project) => {
    const projectStatus = project.statusId ? statusById.get(project.statusId) : undefined;
    const priority = project.priorityId ? priorityById.get(project.priorityId) : undefined;
    const client = project.clientId ? clientById.get(project.clientId) : undefined;
    return {
      id: project.id,
      title: project.name,
      clientId: project.clientId ?? "",
      clientName: client?.name ?? "",
      description: project.description ?? "",
      priority: priority?.code ?? priority?.name ?? "—",
      budget: project.budget == null ? "" : String(project.budget),
      targetDate: project.plannedEndDate ?? "",
      status: "CONVERTED" as const,
      projectId: project.id,
      projectStatusCode: projectStatus?.code,
      projectStatusName: projectStatus?.name,
      isProjectRecord: true,
      siteAddress: project.siteAddress,
      pocName: project.sitePocName,
      pocPhone: project.sitePocPhone,
      pocEmail: project.sitePocEmail,
      createdAt: project.createdAt
    };
  });
  return [...localRows, ...savedProjects].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function filterRequirements(rows: Requirement[], search: string, clientId: string, priority: string, status: string): Requirement[] {
  const query = search.trim().toLocaleLowerCase();
  return rows.filter((row) => {
    if (query && ![row.title, row.description, row.clientName].some((value) => value.toLocaleLowerCase().includes(query))) return false;
    if (clientId && row.clientId !== clientId) return false;
    if (priority && row.priority !== priority) return false;
    if (status === "NEW" && row.status !== "NEW") return false;
    if (status === "CONVERTED" && row.status !== "CONVERTED") return false;
    if (status.startsWith("PROJECT:") && (row.status !== "CONVERTED" || row.projectStatusCode !== status.slice(8))) return false;
    return true;
  });
}

export default function Requirements() {
  const { user } = useAuth();
  const orgId = user?.organizationId;
  const navigate = useNavigate();
  const [reqs, setReqs] = useState<Requirement[]>(() => loadReqs(orgId));
  const [projects, setProjects] = useState<Project[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [statuses, setStatuses] = useState<Lookup[]>([]);
  const [priorities, setPriorities] = useState<Lookup[]>([]);
  const [wizard, setWizard] = useState(false);
  const [editReq, setEditReq] = useState<Requirement | null>(null);
  const [convertReq, setConvert] = useState<Requirement | null>(null);
  const [documentReq, setDocumentReq] = useState<Requirement | null>(null);
  const [search, setSearch] = useState("");
  const [clientFilter, setClientFilter] = useState("");
  const [priorityFilter, setPriorityFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const canReadProjects = user?.permissions.includes("project.read") ?? false;

  useEffect(() => {
    api.clients().then(setClients).catch(() => setClients([]));
    api.projectStatuses().then(setStatuses).catch(() => setStatuses([]));
    api.projectPriorities().then(setPriorities).catch(() => setPriorities([]));
    if (!canReadProjects) {
      setProjects([]);
      return;
    }
    api.projects({ page: 1, pageSize: 100 }).then(async (first) => {
      const remainingPages = Array.from({ length: Math.max(0, first.pagination.totalPages - 1) }, (_, index) => index + 2);
      const rest = await Promise.all(remainingPages.map((page) => api.projects({ page, pageSize: 100 })));
      setProjects([...first.data, ...rest.flatMap((result) => result.data)]);
    }).catch(() => setProjects([]));
  }, [canReadProjects]);

  useEffect(() => { setReqs(loadReqs(orgId)); }, [orgId]);

  function persist(next: Requirement[]) {
    setReqs(next);
    saveReqs(orgId, next);
  }

  const rows = mergeProjectRequirements(reqs, projects, statuses, priorities, clients);
  const filteredRows = filterRequirements(rows, search, clientFilter, priorityFilter, statusFilter);
  const hasFilters = Boolean(search || clientFilter || priorityFilter || statusFilter);
  function clearFilters() {
    setSearch("");
    setClientFilter("");
    setPriorityFilter("");
    setStatusFilter("");
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Client Requirements</h1>
          <div className="page-sub">Capture incoming client requirements, then convert them into projects.</div>
        </div>
        <div className="head-actions">
          <button className="btn primary" onClick={() => setWizard(true)}>+ New Requirement</button>
        </div>
      </div>

      <div className="filter-bar">
        <input className="filter-search" type="search" aria-label="Search requirements" placeholder="Search requirements…" value={search} onChange={(event) => setSearch(event.target.value)} />
        <select aria-label="Filter requirements by client" value={clientFilter} onChange={(event) => setClientFilter(event.target.value)}>
          <option value="">All Clients</option>
          {clients.map((client) => <option key={client.id} value={client.id}>{client.name}</option>)}
        </select>
        <select aria-label="Filter requirements by priority" value={priorityFilter} onChange={(event) => setPriorityFilter(event.target.value)}>
          <option value="">All Priorities</option>
          {priorities.map((priority) => <option key={priority.id} value={priority.code}>{priority.name}</option>)}
        </select>
        <select aria-label="Filter requirements by status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
          <option value="">All Statuses</option>
          <option value="NEW">New</option>
          <option value="CONVERTED">Converted</option>
          {statuses.map((status) => <option key={status.id} value={`PROJECT:${status.code}`}>{status.name}</option>)}
        </select>
        {hasFilters && <button type="button" className="btn btn-sm" onClick={clearFilters}>Clear filters</button>}
        <span className="muted" aria-live="polite">Showing {filteredRows.length} of {rows.length}</span>
      </div>

      <div className="table-wrap">
        <table>
          <thead>
            <tr><th>Requirement</th><th>Client</th><th>Priority</th><th>Target Date</th><th>Created</th><th>Status</th><th></th></tr>
          </thead>
          <tbody>
            {filteredRows.length === 0 ? (
              <tr><td colSpan={7}><div className="empty">{rows.length === 0 ? "No requirements yet. Capture your first client requirement." : "No requirements match these filters."}</div></td></tr>
            ) : (
              filteredRows.map((r) => (
                <tr key={r.id}>
                  <td>
                    <div className="cell-title">{r.title}</div>
                    <div className="cell-code" style={{ maxWidth: 320, whiteSpace: "normal" }}>{r.description}</div>
                    {r.siteAddress && <div className="cell-code" style={{ maxWidth: 320, whiteSpace: "normal" }}>Site: {r.siteAddress}{r.pocName ? ` · ${r.pocName}` : ""}{r.pocPhone ? ` ${r.pocPhone}` : ""}</div>}
                  </td>
                  <td>{r.clientName || "—"}</td>
                  <td>{r.priority}</td>
                  <td>{formatDate(r.targetDate)}</td>
                  <td style={{ whiteSpace: "nowrap" }}>{formatDateTime(r.createdAt)}</td>
                  <td><span className={`badge ${r.status === "CONVERTED" ? "green" : "blue"}`}>{r.projectStatusName ?? (r.status === "CONVERTED" ? "Converted" : "New")}</span></td>
                  <td>
                    <div className="row-actions">
                      {r.status === "CONVERTED" && r.projectId ? (
                        <>
                          <button className="btn btn-sm" onClick={() => setDocumentReq(r)}>Documents</button>
                          <button className="btn btn-sm" onClick={() => navigate(`/projects/${r.projectId}`)}>Open Project</button>
                        </>
                      ) : (
                        <>
                          <button className="btn btn-sm" onClick={() => setEditReq(r)}>Edit / Documents</button>
                          <button className="btn btn-sm primary" onClick={() => setConvert(r)}>Convert →</button>
                        </>
                      )}
                      {!r.isProjectRecord && (
                        <button className="btn btn-sm danger" onClick={() => {
                          if (!confirmAction(`Delete the requirement "${r.title}"? This cannot be undone.`)) return;
                          if (r.status !== "CONVERTED") discardDraftFiles(r.id);
                          persist(reqs.filter((x) => x.id !== r.id));
                        }}>Delete</button>
                      )}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {(wizard || editReq) && (
        <RequirementWizard
          initial={editReq ?? undefined}
          clients={clients}
          statuses={statuses}
          priorities={priorities}
          onClose={() => { setWizard(false); setEditReq(null); }}
          onCreated={(req, project) => {
            const saved = { ...req, status: (project ? "CONVERTED" : "NEW") as Requirement["status"], projectId: project?.id };
            persist(reqs.some((x) => x.id === req.id) ? reqs.map((x) => (x.id === req.id ? saved : x)) : [saved, ...reqs]);
            setWizard(false);
            setEditReq(null);
            if (project) navigate(`/planning`);
          }}
        />
      )}

      {documentReq?.projectId && (
        <div className="modal-overlay">
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="requirement-documents-title" style={{ width: "min(640px, calc(100vw - 40px))" }} onClick={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <span id="requirement-documents-title">Requirement Documents: {documentReq.title}</span>
              <button type="button" className="icon-btn" aria-label="Close documents" onClick={() => setDocumentReq(null)}>✕</button>
            </div>
            <div className="modal-body">
              <AttachmentsPanel key={documentReq.projectId} projectId={documentReq.projectId} categories={["REQUIREMENT"]} defaultCategory="REQUIREMENT" />
            </div>
            <div className="modal-foot">
              <button type="button" className="btn" onClick={() => setDocumentReq(null)}>Close</button>
            </div>
          </div>
        </div>
      )}

      {convertReq && (
        <ConvertModal
          requirement={convertReq}
          clients={clients}
          statuses={statuses}
          priorities={priorities}
          onClose={() => setConvert(null)}
          onConverted={(projectId) => {
            persist(reqs.map((x) => x.id === convertReq.id ? { ...x, status: "CONVERTED", projectId } : x));
            setConvert(null);
            navigate(`/planning`);
          }}
        />
      )}
    </>
  );
}

function pickStatusId(statuses: Lookup[]): string {
  const planning = statuses.find((s) => s.code === "PLANNING");
  if (!planning) throw new Error("Planning status is not configured. Cannot convert this requirement to a project.");
  return planning.id;
}
function pickPriorityId(priorities: Lookup[], code: string): string | undefined {
  return priorities.find((p) => p.code === code)?.id ?? priorities.find((p) => p.code === "MEDIUM")?.id;
}
function genCode() {
  return `PRJ-${Math.floor(1000 + Math.random() * 9000)}`;
}

function RequirementWizard(props: {
  initial?: Requirement;
  clients: Client[];
  statuses: Lookup[];
  priorities: Lookup[];
  onClose: () => void;
  onCreated: (req: Requirement, project?: { id: string }) => void;
}) {
  const [step, setStep] = useState(1);
  const { user } = useAuth();
  const canAttach = uploadableCategories(user?.permissions ?? []).includes("REQUIREMENT");
  // The requirement id doubles as the id its documents are stored under until it becomes a project.
  const [draftId] = useState(() => props.initial?.id ?? crypto.randomUUID());
  const savedRef = useRef(false);
  const [form, setForm] = useState<Record<string, string>>({
    title: props.initial?.title ?? "",
    clientId: props.initial?.clientId ?? "",
    description: props.initial?.description ?? "",
    priority: props.initial?.priority ?? "MEDIUM",
    budget: props.initial?.budget ?? "",
    targetDate: props.initial?.targetDate ?? ""
  });
  const [site, setSite] = useState<SiteValues>({
    siteAddress: props.initial?.siteAddress ?? "",
    pocName: props.initial?.pocName ?? "",
    pocPhone: props.initial?.pocPhone ?? "",
    pocEmail: props.initial?.pocEmail ?? ""
  });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));

  const client = props.clients.find((c) => c.id === form.clientId);

  function next(e: FormEvent) {
    e.preventDefault();
    if (!form.title.trim()) { setError("Requirement title is required."); return; }
    setError(null);
    setStep(2);
  }

  function buildReq(): Requirement {
    return {
      id: draftId,
      title: form.title.trim(),
      clientId: form.clientId,
      clientName: client?.name ?? "",
      description: form.description,
      priority: form.priority,
      budget: form.budget,
      targetDate: form.targetDate,
      siteAddress: site.siteAddress.trim() || undefined,
      pocName: site.pocName.trim() || undefined,
      pocPhone: site.pocPhone.trim() || undefined,
      pocEmail: site.pocEmail.trim() || undefined,
      status: "NEW",
      createdAt: props.initial?.createdAt ?? new Date().toISOString()
    };
  }

  async function saveOnly() {
    savedRef.current = true;
    props.onCreated(buildReq());
  }

  // Closing a brand-new requirement without saving discards the files already uploaded for it.
  function close() {
    if (!savedRef.current && !props.initial) discardDraftFiles(draftId);
    props.onClose();
  }

  async function convertNow() {
    setSaving(true);
    setError(null);
    try {
      const project = await api.createProject({
        code: genCode(),
        name: form.title.trim(),
        description: form.description || undefined,
        clientId: form.clientId || undefined,
        statusId: pickStatusId(props.statuses),
        priorityId: pickPriorityId(props.priorities, form.priority),
        plannedEndDate: form.targetDate || undefined,
        budget: form.budget ? Number(form.budget) : undefined,
        currencyCode: "INR",
        ...sitePayload(site)
      });
      if (canAttach) await adoptDraftFiles(project.id, draftId);
      savedRef.current = true;
      props.onCreated(buildReq(), project);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to convert to project.");
      setSaving(false);
    }
  }

  return (
    <div className="modal-overlay">
      <div className="modal" style={{ maxWidth: 640 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h3>{props.initial ? "Edit Requirement" : "New Requirement"} · Step {step} of 2</h3>
          <button className="icon-btn" onClick={close}>✕</button>
        </div>

        {step === 1 ? (
          <form onSubmit={next}>
            <div className="modal-body">
              {error && <div className="form-error">{error}</div>}
              <div className="field">
                <label>Requirement Title *</label>
                <input value={form.title} onChange={(e) => set("title", e.target.value)} placeholder="Build a 3-tower residential complex" required />
              </div>
              <div className="field">
                <label>Client</label>
                <select value={form.clientId} onChange={(e) => set("clientId", e.target.value)}>
                  <option value="">—</option>
                  {props.clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>
              <div className="field">
                <label>Description / Scope</label>
                <textarea rows={3} value={form.description} onChange={(e) => set("description", e.target.value)} placeholder="Describe what the client needs…" />
              </div>
              <div className="row2">
                <div className="field">
                  <label>Priority</label>
                  <select value={form.priority} onChange={(e) => set("priority", e.target.value)}>
                    <option value="LOW">Low</option>
                    <option value="MEDIUM">Medium</option>
                    <option value="HIGH">High</option>
                    <option value="CRITICAL">Critical</option>
                  </select>
                </div>
                <div className="field">
                  <label>Target Date</label>
                  <input type="date" value={form.targetDate} onChange={(e) => set("targetDate", e.target.value)} />
                </div>
              </div>
              <div className="field">
                <label>Estimated Budget</label>
                <input type="number" value={form.budget} onChange={(e) => set("budget", e.target.value)} placeholder="0" />
              </div>
              <SiteFields value={site} onChange={setSite} />
              <div className="muted" style={{ fontSize: 12, margin: "-6px 0 14px" }}>Optional now. The destination address and contact can be added or changed later from the project or Planning.</div>
              {canAttach && (
                <div className="field">
                  <label>Attachments</label>
                  <RequirementFiles draftId={draftId} />
                </div>
              )}
            </div>
            <div className="modal-foot">
              <button type="button" className="btn" onClick={close}>Cancel</button>
              <button className="btn primary">Next →</button>
            </div>
          </form>
        ) : (
          <>
            <div className="modal-body">
              {error && <div className="form-error">{error}</div>}
              <p className="muted" style={{ marginTop: 0 }}>Review the requirement. You can save it as a draft or convert it directly into a project.</p>
              <div className="meta-grid">
                <div className="meta-item"><div className="meta-label">Title</div><div className="meta-value">{form.title}</div></div>
                <div className="meta-item"><div className="meta-label">Client</div><div className="meta-value">{client?.name ?? "—"}</div></div>
                <div className="meta-item"><div className="meta-label">Priority</div><div className="meta-value">{form.priority}</div></div>
                <div className="meta-item"><div className="meta-label">Target Date</div><div className="meta-value">{formatDate(form.targetDate)}</div></div>
                <div className="meta-item"><div className="meta-label">Budget</div><div className="meta-value">{form.budget ? `INR ${Number(form.budget).toLocaleString()}` : "—"}</div></div>
                <div className="meta-item" style={{ gridColumn: "1 / -1" }}><div className="meta-label">Site / destination address</div><div className="meta-value">{site.siteAddress || "—"}</div></div>
                <div className="meta-item"><div className="meta-label">Site contact</div><div className="meta-value">{site.pocName || "—"}</div></div>
                <div className="meta-item"><div className="meta-label">Phone</div><div className="meta-value">{site.pocPhone || "—"}</div></div>
                <div className="meta-item"><div className="meta-label">Email</div><div className="meta-value">{site.pocEmail || "—"}</div></div>
              </div>
              {form.description && (
                <div style={{ marginTop: 12 }}>
                  <div className="meta-label">Description</div>
                  <div style={{ marginTop: 4 }}>{form.description}</div>
                </div>
              )}
              {canAttach && (
                <div style={{ marginTop: 14 }}>
                  <div className="meta-label">Attachments</div>
                  <RequirementFiles draftId={draftId} readOnly />
                </div>
              )}
            </div>
            <div className="modal-foot">
              <button type="button" className="btn" onClick={() => setStep(1)}>← Back</button>
              <button type="button" className="btn" onClick={saveOnly} disabled={saving}>Save as Draft</button>
              <button type="button" className="btn primary" onClick={convertNow} disabled={saving}>{saving ? <span className="spinner" /> : "Convert to Project"}</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function ConvertModal(props: {
  requirement: Requirement;
  clients: Client[];
  statuses: Lookup[];
  priorities: Lookup[];
  onClose: () => void;
  onConverted: (projectId: string) => void;
}) {
  const r = props.requirement;
  const { user } = useAuth();
  const canAttach = uploadableCategories(user?.permissions ?? []).includes("REQUIREMENT");
  const [code, setCode] = useState(genCode());
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function convert() {
    setSaving(true);
    setError(null);
    try {
      const project = await api.createProject({
        code: code.trim(),
        name: r.title,
        description: r.description || undefined,
        clientId: r.clientId || undefined,
        statusId: pickStatusId(props.statuses),
        priorityId: pickPriorityId(props.priorities, r.priority),
        plannedEndDate: r.targetDate || undefined,
        budget: r.budget ? Number(r.budget) : undefined,
        currencyCode: "INR",
        ...sitePayload({ siteAddress: r.siteAddress ?? "", pocName: r.pocName ?? "", pocPhone: r.pocPhone ?? "", pocEmail: r.pocEmail ?? "" })
      });
      if (canAttach) await adoptDraftFiles(project.id, r.id);
      props.onConverted(project.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to convert to project.");
      setSaving(false);
    }
  }

  return (
    <div className="modal-overlay">
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h3>Convert to Project</h3>
          <button className="icon-btn" onClick={props.onClose}>✕</button>
        </div>
        <div className="modal-body">
          {error && <div className="form-error">{error}</div>}
          <p className="muted" style={{ marginTop: 0 }}>Create a project from requirement “{r.title}”.</p>
          <div className="field">
            <label>Project Code *</label>
            <input value={code} onChange={(e) => setCode(e.target.value)} required />
          </div>
          <div className="meta-grid">
            <div className="meta-item"><div className="meta-label">Name</div><div className="meta-value">{r.title}</div></div>
            <div className="meta-item"><div className="meta-label">Client</div><div className="meta-value">{r.clientName || "—"}</div></div>
            <div className="meta-item"><div className="meta-label">Priority</div><div className="meta-value">{r.priority}</div></div>
            <div className="meta-item"><div className="meta-label">Target Date</div><div className="meta-value">{formatDate(r.targetDate)}</div></div>
          </div>
          {canAttach && (
            <div style={{ marginTop: 14 }}>
              <div className="meta-label">Attachments</div>
              <RequirementFiles draftId={r.id} disabled={saving} />
            </div>
          )}
        </div>
        <div className="modal-foot">
          <button className="btn" onClick={props.onClose}>Cancel</button>
          <button className="btn primary" onClick={convert} disabled={saving}>{saving ? <span className="spinner" /> : "Create Project"}</button>
        </div>
      </div>
    </div>
  );
}
