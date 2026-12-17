import { useEffect, useId, useRef, type ReactNode } from "react";
import { ArrowUpRight, AtSign, Check, CircleAlert, Clock3, Cloud, Command, Grid2X2, Mail, Monitor, Sparkles, X, Zap } from "lucide-react";
import type { Account, Mode, ServiceId } from "./types";
import { engineName, modeName } from "./model";

const icons = { gmail: Mail, chatgpt: Command, claude: Sparkles, antigravity: Zap, gemini: Cloud, ai_studio: AtSign };

export function ServiceIcon({ id }: { id: ServiceId }) {
  const Icon = icons[id];
  return <span className={`service-icon service-${id}`} aria-hidden="true"><Icon size={15} strokeWidth={2} /></span>;
}

export function Brand() {
  return <span className="brand-mark" aria-hidden="true"><Grid2X2 size={21} strokeWidth={2.5} /></span>;
}

export function Avatar({ account }: { account: Account }) {
  const initials = account.display_name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join("").toUpperCase();
  return <span className="avatar" style={{ borderColor: account.color }} aria-hidden="true">{initials}</span>;
}

export function EngineLabel({ account }: { account: Account }) {
  return <span className="engine-label" title={engineName(account.profile.engine)}><Monitor size={12} />{account.profile.engine === "edge" ? "Edge" : "Chrome"}</span>;
}

export function ModeIcon({ mode }: { mode: Mode }) {
  return mode === "web" ? <ArrowUpRight size={14} /> : mode === "window" ? <Monitor size={14} /> : <Zap size={14} />;
}

export function ModeLabel({ mode }: { mode: Mode }) {
  return <span className="inline-icon"><ModeIcon mode={mode} />{modeName(mode)}</span>;
}

export function StatusPill({ tone, children }: { tone: "success" | "warning" | "neutral" | "danger"; children: ReactNode }) {
  const Icon = { success: Check, warning: CircleAlert, danger: CircleAlert, neutral: Clock3 }[tone];
  return <span className={`status-pill ${tone}`}><Icon size={12} aria-hidden="true" />{children}</span>;
}

export function Modal({ title, closeLabel, children, onClose, drawer = false, wide = false }: {
  title: string; closeLabel: string; children: ReactNode; onClose: () => void; drawer?: boolean; wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    dialog?.querySelector<HTMLElement>("[data-initial-focus]")?.focus();
    return () => dialog?.close();
  }, []);
  return <dialog ref={ref} className={`modal ${drawer ? "drawer" : ""} ${wide ? "wide" : ""}`} aria-labelledby={id}
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <header className="modal-header"><h2 id={id}>{title}</h2><button type="button" className="icon-button" aria-label={closeLabel} onClick={onClose}><X size={19} /></button></header>
    <div className="modal-body">{children}</div>
  </dialog>;
}

export function Empty({ icon, title, description, action }: { icon: ReactNode; title: string; description?: string; action?: ReactNode }) {
  return <div className="empty"><span className="empty-icon">{icon}</span><h3>{title}</h3>{description && <p>{description}</p>}{action}</div>;
}

export function Section({ title, note, actions, children }: { title: string; note?: string; actions?: ReactNode; children: ReactNode }) {
  return <section className="panel"><div className="section-header"><div><h2>{title}</h2>{note && <p>{note}</p>}</div>{actions}</div>{children}</section>;
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}

export function CheckField({ value, onChange, children }: { value: boolean; onChange: (value: boolean) => void; children: ReactNode }) {
  return <label className="check-field"><input type="checkbox" checked={value} onChange={event => onChange(event.target.checked)} /><span>{children}</span></label>;
}

export function InlineError({ code, message }: { code: string; message: string }) {
  return <p role="alert" className="notice danger"><CircleAlert size={16} /><span>{message}<small className="error-code">{code}</small></span></p>;
}

export function PageTitle({ title, description, actions }: { title: string; description: string; actions?: ReactNode }) {
  return <div className="page-title"><div><h1>{title}</h1><p>{description}</p></div>{actions}</div>;
}
