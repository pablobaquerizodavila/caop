"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";

import {
  documentVersionUrl,
  replaceDocumentVersion,
  setDocumentDates,
  uploadCustomerDocument,
} from "@/app/lib/actions";
import type { CustomerDoc } from "@/app/lib/format";

const DOC_LABELS: Record<string, string> = {
  RUC: "RUC (escaneado)",
  CEDULA: "Cédula de identidad",
  APPOINTMENT: "Nombramiento legal",
};

const DOC_ACCEPT = ".pdf,.png,.jpg,.jpeg,application/pdf,image/*";
const CANONICAL = ["RUC", "CEDULA", "APPOINTMENT"];

/** ISO (aaaa-mm-dd) -> dd/mm/aaaa para mostrar/editar. */
function isoToDMY(iso?: string | null): string {
  if (!iso) return "";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "";
}

/** Máscara: deja solo dígitos y los agrupa como dd/mm/aaaa. */
function maskDMY(s: string): string {
  const d = s.replace(/\D/g, "").slice(0, 8);
  return [d.slice(0, 2), d.slice(2, 4), d.slice(4, 8)].filter(Boolean).join("/");
}

/** dd/mm/aaaa -> ISO aaaa-mm-dd. "" => null (borrar). Inválida => false. */
function dmyToIso(s: string): string | null | false {
  const t = s.trim();
  if (!t) return null;
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t);
  if (!m) return false;
  const dd = +m[1], mm = +m[2], yy = +m[3];
  const dt = new Date(yy, mm - 1, dd);
  if (dt.getFullYear() !== yy || dt.getMonth() !== mm - 1 || dt.getDate() !== dd) return false;
  return `${String(yy).padStart(4, "0")}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
}

/** Campo editable de fecha de vencimiento en formato dd/mm/aaaa (guarda al salir o Enter). */
function ExpiryEditor({
  iso,
  busy,
  onSave,
}: {
  iso?: string | null;
  busy: boolean;
  onSave: (iso: string | null) => void;
}) {
  const [text, setText] = useState(isoToDMY(iso));
  const [err, setErr] = useState(false);

  // Valor ISO para el selector nativo (vacío si el texto aún no es una fecha válida).
  const parsedNow = dmyToIso(text);
  const pickerValue = typeof parsedNow === "string" ? parsedNow : "";

  function saveIso(next: string | null) {
    setErr(false);
    if ((next ?? null) === (iso ?? null)) return; // sin cambios
    onSave(next);
  }

  function commit() {
    const parsed = dmyToIso(text);
    if (parsed === false) { setErr(true); return; }
    saveIso(parsed);
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
      <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
        <input
          type="text"
          inputMode="numeric"
          placeholder="dd/mm/aaaa"
          value={text}
          disabled={busy}
          onChange={(e) => { setText(maskDMY(e.target.value)); setErr(false); }}
          onBlur={commit}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); (e.target as HTMLInputElement).blur(); } }}
          style={{ fontSize: 12, width: 120, borderColor: err ? "var(--danger, #f87171)" : undefined }}
          title="Fecha de vencimiento — escribe dd/mm/aaaa y presiona Enter"
        />
        <input
          type="date"
          min="1970-01-01"
          value={pickerValue}
          disabled={busy}
          onChange={(e) => { const isov = e.target.value; setText(isoToDMY(isov)); saveIso(isov || null); }}
          style={{ fontSize: 12, width: 150 }}
          title="Elegir del calendario (desde 01/01/1970)"
        />
      </div>
      {err ? <span style={{ fontSize: 11, color: "var(--danger, #f87171)" }}>Formato inválido (dd/mm/aaaa)</span> : null}
    </div>
  );
}

/** Badge de vigencia según la fecha de vencimiento. */
function ExpiryBadge({ expiry }: { expiry?: string | null }) {
  if (!expiry) return <span style={{ color: "var(--muted-2)", fontSize: 12 }}>— sin fecha —</span>;
  const d = new Date(expiry + "T00:00:00");
  const days = Math.ceil((d.getTime() - Date.now()) / 86400000);
  const fecha = d.toLocaleDateString("es-EC");
  if (days < 0) return <span><span className="pill crit">Vencido</span> <span className="mono" style={{ fontSize: 12 }}>{fecha}</span></span>;
  if (days <= 30) return <span><span className="pill warn">Vence en {days}d</span> <span className="mono" style={{ fontSize: 12 }}>{fecha}</span></span>;
  return <span><span className="pill ok">Vigente</span> <span className="mono" style={{ fontSize: 12 }}>{fecha}</span></span>;
}

export function CustomerDocuments({
  docs,
  customerId,
  canEdit = false,
}: {
  docs: CustomerDoc[];
  customerId: string;
  canEdit?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const replaceRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const addRef = useRef<HTMLInputElement | null>(null);
  const [addType, setAddType] = useState("APPOINTMENT");
  const [addExpiry, setAddExpiry] = useState("");

  async function open(docId: string, version: number) {
    setBusy(docId);
    try {
      const url = await documentVersionUrl(docId, version);
      if (url) window.open(url, "_blank", "noopener,noreferrer");
    } finally {
      setBusy(null);
    }
  }

  async function replace(docId: string) {
    const file = replaceRefs.current[docId]?.files?.[0];
    if (!file) return;
    setBusy(docId);
    setMsg(null);
    try {
      const fd = new FormData();
      fd.append("file", file, file.name);
      const r = await replaceDocumentVersion(docId, customerId, fd);
      setMsg(r.ok ? "Documento reemplazado (nueva versión)." : `Error: ${r.error}`);
      if (r.ok && replaceRefs.current[docId]) replaceRefs.current[docId]!.value = "";
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  async function saveExpiry(docId: string, value: string | null) {
    setBusy(docId + ":date");
    setMsg(null);
    try {
      const r = await setDocumentDates(docId, customerId, { expiry_date: value || null });
      setMsg(r.ok ? "Fecha de vencimiento actualizada." : `Error: ${r.error}`);
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  async function add() {
    const file = addRef.current?.files?.[0];
    if (!file) { setMsg("Selecciona un archivo."); return; }
    let isoExpiry: string | null = null;
    if (addExpiry.trim()) {
      const parsed = dmyToIso(addExpiry);
      if (parsed === false) { setMsg("Fecha de vencimiento inválida (usa dd/mm/aaaa)."); return; }
      isoExpiry = parsed;
    }
    setBusy("add");
    setMsg(null);
    try {
      const fd = new FormData();
      fd.append("file", file, file.name);
      if (isoExpiry) fd.append("expiry_date", isoExpiry);
      const r = await uploadCustomerDocument(customerId, addType, fd);
      setMsg(r.ok ? "Documento agregado." : `Error: ${r.error}`);
      if (r.ok && addRef.current) addRef.current.value = "";
      if (r.ok) setAddExpiry("");
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  const presentTypes = new Set(docs.map((d) => d.doc_type));
  const missing = CANONICAL.filter((t) => !presentTypes.has(t));

  return (
    <div className="stack" style={{ gap: 10 }}>
      {docs.length === 0 ? (
        <div className="empty">Sin documentos legales cargados (RUC, cédula, nombramiento).</div>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table className="tbl" style={{ width: "100%" }}>
            <thead>
              <tr><th>Documento</th><th>Archivo</th><th>Vencimiento</th><th>Cargado</th><th></th>{canEdit ? <th>Reemplazar</th> : null}</tr>
            </thead>
            <tbody>
              {docs.map((d) => {
                const v = d.versions?.[d.versions.length - 1];
                return (
                  <tr key={d.id}>
                    <td>{DOC_LABELS[d.doc_type] ?? d.doc_type}{d.versions?.length > 1 ? <span style={{ color: "var(--muted-2)", fontSize: 11 }}> · v{v?.version}</span> : null}</td>
                    <td className="mono" style={{ fontSize: 12 }}>{v?.filename ?? "—"}</td>
                    <td>
                      {canEdit ? (
                        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                          <ExpiryEditor
                            key={v?.expiry_date ?? "none"}
                            iso={v?.expiry_date}
                            busy={busy === d.id + ":date"}
                            onSave={(iso) => saveExpiry(d.id, iso)}
                          />
                          <ExpiryBadge expiry={v?.expiry_date} />
                        </div>
                      ) : (
                        <ExpiryBadge expiry={v?.expiry_date} />
                      )}
                    </td>
                    <td className="mono" style={{ color: "var(--muted)", fontSize: 12 }}>
                      {v?.created_at ? new Date(v.created_at).toLocaleDateString("es-EC") : "—"}
                    </td>
                    <td>
                      {v ? (
                        <button className="btn ghost" disabled={busy === d.id} onClick={() => open(d.id, v.version)}>
                          {busy === d.id ? "…" : "Ver / descargar"}
                        </button>
                      ) : null}
                    </td>
                    {canEdit ? (
                      <td>
                        <input
                          ref={(el) => { replaceRefs.current[d.id] = el; }}
                          type="file"
                          accept={DOC_ACCEPT}
                          disabled={busy === d.id}
                          onChange={() => replace(d.id)}
                          style={{ fontSize: 12 }}
                        />
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {canEdit && missing.length ? (
        <div className="form-row" style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}>
          <label className="field"><span>Agregar documento</span>
            <select value={addType} onChange={(e) => setAddType(e.target.value)}>
              {missing.map((t) => <option key={t} value={t}>{DOC_LABELS[t] ?? t}</option>)}
            </select>
          </label>
          <label className="field"><span>Vence (opcional)</span>
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <input type="text" inputMode="numeric" placeholder="dd/mm/aaaa" value={addExpiry}
                onChange={(e) => setAddExpiry(maskDMY(e.target.value))} style={{ width: 120 }} />
              <input type="date" min="1970-01-01"
                value={typeof dmyToIso(addExpiry) === "string" ? (dmyToIso(addExpiry) as string) : ""}
                onChange={(e) => setAddExpiry(isoToDMY(e.target.value))}
                style={{ width: 150 }} title="Elegir del calendario (desde 01/01/1970)" />
            </div>
          </label>
          <label className="field" style={{ minWidth: 200 }}><span>Archivo (PDF)</span>
            <input ref={addRef} type="file" accept={DOC_ACCEPT} />
          </label>
          <button className="btn" disabled={busy === "add"} onClick={add}>Agregar</button>
        </div>
      ) : null}

      {msg ? <div style={{ fontSize: 12.5, color: "var(--muted)" }}>{msg}</div> : null}
    </div>
  );
}
