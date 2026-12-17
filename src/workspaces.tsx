import { useEffect, useState } from "react";
import { Check, ChevronDown, ChevronUp, Layers3, Play, Plus, RotateCcw, Star, Trash2, X } from "lucide-react";
import { listen } from "@tauri-apps/api/event";
import { api } from "./api";
import { describeItem, displayEmail, errorMessage, identityIndex, statusLabel, type Translate } from "./model";
import type { Dashboard, Mode, Workspace, WorkspaceInput, WorkspaceItem, WorkspacePlan, WorkspaceResult } from "./types";
import { CheckField, Empty, Field, InlineError, Modal, PageTitle, StatusPill } from "./ui";

export function WorkspacesPage({ data, t, edit, launch }: {
  data: Dashboard; t: Translate; edit: (workspace?: Workspace) => void; launch: (workspace: Workspace) => void;
}) {
  const index = identityIndex(data);
  return <>
    <PageTitle title="Workspace" description={t("Lưu bộ dịch vụ và mở chúng cùng một lượt.", "Save a set of services and launch them together.")}
      actions={<button className="button primary" onClick={() => edit()}><Plus size={17} />{t("Tạo workspace", "Create workspace")}</button>} />
    {data.workspaces.length ? <div className="grid-cards">
      {data.workspaces.map(workspace => <article className="panel workspace-card" key={workspace.id}>
        <header><span className="stat-icon blue"><Layers3 size={19} /></span><div><h2>{workspace.name}</h2>
          {workspace.description && <p>{workspace.description}</p>}</div>{workspace.pinned && <Star size={16} className="favorite-star" />}</header>
        <ul className="workspace-items">{workspace.items.slice(0, 5).map((item, position) => <li key={position}>
          <span>{describeItem(item, index, data).title}</span></li>)}</ul>
        {workspace.items.length > 5 && <p className="muted">+{workspace.items.length - 5} {t("mục", "items")}</p>}
        <footer><button className="button small" onClick={() => edit(workspace)}>{t("Sửa", "Edit")}</button>
          <button className="button primary small" onClick={() => launch(workspace)}><Play size={14} />{t("Mở workspace", "Launch workspace")}</button></footer>
      </article>)}
    </div> : <div className="panel"><Empty icon={<Layers3 size={24} />} title={t("Chưa có workspace", "No workspaces")}
      description={t("Chọn tài khoản, dịch vụ và chế độ mở cho mỗi mục.", "Choose an account, service and launch mode for each item.")}
      action={<button className="button primary" onClick={() => edit()}><Plus size={16} />{t("Tạo workspace", "Create workspace")}</button>} /></div>}
  </>;
}

export function WorkspaceEditor({ data, t, workspace, close, refresh }: {
  data: Dashboard; t: Translate; workspace?: Workspace; close: () => void; refresh: () => Promise<void>;
}) {
  const [input, setInput] = useState<WorkspaceInput>({
    name: workspace?.name ?? "", description: workspace?.description ?? "", pinned: workspace?.pinned ?? false, items: workspace?.items ?? [],
  });
  const [chosen, setChosen] = useState("");
  const [mode, setMode] = useState<Mode>("web");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [remove, setRemove] = useState(false);
  const index = identityIndex(data);
  const usable = Array.from(index.values()).filter(target => !target.account.archived_at && target.identity.enabled);
  const selected = index.get(chosen);
  const local = data.environments.find(row => row.current);
  const env = selected?.identity.binding?.environment_id ?? local?.id;
  const item: WorkspaceItem = { identity_id: chosen, mode, environment_id: mode === "native" ? env ?? null : null };
  const addable = chosen && (mode !== "native" || (selected?.service.native && env)) &&
    !input.items.some(current => current.identity_id === chosen && current.mode === mode && current.environment_id === item.environment_id);
  function swap(position: number, delta: number) {
    const items = [...input.items];
    [items[position], items[position + delta]] = [items[position + delta], items[position]];
    setInput({ ...input, items });
  }
  async function run(fn: () => Promise<unknown>) {
    setBusy(true); setError("");
    try { await fn(); await refresh(); close(); } catch (error) { setError(String(error)); setBusy(false); }
  }
  return <Modal wide title={workspace ? t("Sửa workspace", "Edit workspace") : t("Tạo workspace", "Create workspace")} closeLabel={t("Đóng", "Close")} onClose={close}>
    <form className="form" onSubmit={event => { event.preventDefault(); void run(() => api.saveWorkspace(workspace?.id ?? null, input)); }}>
      <Field label={t("Tên workspace", "Workspace name")}><input autoFocus required maxLength={90} value={input.name} onChange={event => setInput({ ...input, name: event.target.value })} /></Field>
      <Field label={t("Mô tả", "Description")}><input maxLength={240} value={input.description} onChange={event => setInput({ ...input, description: event.target.value })} /></Field>
      <CheckField value={input.pinned} onChange={value => setInput({ ...input, pinned: value })}>{t("Ghim workspace", "Pin workspace")}</CheckField>
      <div className="form-grid"><Field label={t("Tài khoản và dịch vụ", "Account and service")}><select value={chosen} onChange={event => { setChosen(event.target.value); setMode("web"); }}>
        <option value="">{t("Chọn một danh tính", "Choose an identity")}</option>
        {usable.map(target => <option key={target.identity.id} value={target.identity.id}>{target.account.display_name} · {target.service.name} · {displayEmail(target.account, data.settings.privacy, target.identity)}</option>)}
      </select></Field>
      <Field label={t("Chế độ", "Mode")}><select value={mode} onChange={event => setMode(event.target.value as Mode)}>
        <option value="web">Web</option><option value="window">Web Window</option>{selected?.service.native && env && <option value="native">Native</option>}</select></Field></div>
      <button className="button" type="button" disabled={!addable || input.items.length >= 30} onClick={() => setInput({ ...input, items: [...input.items, item] })}><Plus size={15} />{t("Thêm mục", "Add item")}</button>
      <ol className="workspace-items editable">{input.items.map((item, position) => {
        const text = describeItem(item, index, data);
        return <li key={`${item.identity_id}-${item.mode}-${item.environment_id}`}>
          <div><strong>{text.title}</strong><small>{text.subtitle}</small></div>
          <div className="row-actions">
            <button type="button" className="icon-button" disabled={position === 0} aria-label={t("Chuyển lên", "Move up")} onClick={() => swap(position, -1)}><ChevronUp size={16} /></button>
            <button type="button" className="icon-button" disabled={position === input.items.length - 1} aria-label={t("Chuyển xuống", "Move down")} onClick={() => swap(position, 1)}><ChevronDown size={16} /></button>
            <button type="button" className="icon-button" aria-label={t("Bỏ mục", "Remove item")} onClick={() => setInput({ ...input, items: input.items.filter((_, index) => index !== position) })}><X size={16} /></button>
          </div>
        </li>;
      })}</ol>
      {error && <InlineError code={error} message={errorMessage(error, t)} />}
      {remove && workspace && <div className="notice warning split"><span>{t("Xóa workspace đã lưu?", "Delete this saved workspace?")}</span>
        <button type="button" className="button danger-button small" onClick={() => void run(() => api.deleteWorkspace(workspace.id))}>{t("Xác nhận xóa", "Confirm delete")}</button></div>}
      <div className="form-footer split">{workspace && <button className="button small" type="button" onClick={() => setRemove(!remove)}><Trash2 size={14} />{t("Xóa", "Delete")}</button>}
        <button className="button primary" disabled={busy || !input.items.length}>{t("Lưu workspace", "Save workspace")}</button></div>
    </form>
  </Modal>;
}

export function WorkspaceLaunch({ data, t, workspace, close, refresh }: {
  data: Dashboard; t: Translate; workspace: Workspace; close: () => void; refresh: () => Promise<void>;
}) {
  const [plan, setPlan] = useState<WorkspacePlan[] | null>(null);
  const [results, setResults] = useState<WorkspaceResult[]>([]);
  const [skip, setSkip] = useState(false);
  const [ack, setAck] = useState(false);
  const [running, setRunning] = useState(false);
  const [complete, setComplete] = useState(false);
  const [runId, setRunId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const index = identityIndex(data);
  const problems = plan?.some(item => item.check.error_code);
  const warnings = plan?.some(item => item.check.confirmation_needed);
  useEffect(() => {
    let live = true;
    void api.preflightWorkspace(workspace.id).then(items => {
      if (!live) return;
      setPlan(items);
      if (items.every(item => !item.check.error_code && !item.check.confirmation_needed)) void run(false, false, null);
    }).catch(error => { if (live) setError(String(error)); });
    return () => { live = false; };
  }, [workspace.id]);
  async function run(skipBlocked: boolean, acknowledge: boolean, retry: string | null) {
    const id = crypto.randomUUID();
    setRunning(true); setComplete(false); setRunId(id); setError("");
    let unlisten: (() => void) | undefined;
    try {
      unlisten = await listen<{ run_id: string; result: WorkspaceResult }>("workspace:progress", event => {
        if (event.payload.run_id !== id) return;
        const result = event.payload.result;
        setResults(prior => [...prior.filter(row => row.position !== result.position), result]);
      });
      const items = await api.launchWorkspace(workspace.id, id, skipBlocked, acknowledge, retry);
      setResults(prior => [...prior.filter(row => !items.some(item => item.position === row.position)), ...items]);
      setComplete(true);
      await refresh();
    } catch (error) {
      if (retry) { setRunId(retry); setComplete(true); }
      setError(String(error));
    }
    finally { unlisten?.(); setRunning(false); }
  }
  const retryable = results.some(row => row.outcome.status === "failed" || row.outcome.status === "cancelled");
  return <Modal wide title={workspace.name} closeLabel={t("Đóng", "Close")} onClose={() => { if (!running) close(); }}>
    <p className="muted">{running ? t("Đang gửi yêu cầu mở…", "Dispatching launch requests…") : complete ?
      t("Kết quả gửi yêu cầu theo từng mục.", "Dispatch results for each item.") : t("Kiểm tra workspace trước khi mở.", "Checking the workspace before launch.")}</p>
    <ol className="workspace-items editable">
      {(plan ?? workspace.items.map((item, position) => ({ item, position, check: null }))).map(row => {
        const outcome = results.find(result => result.position === row.position)?.outcome;
        const code = outcome?.error_code ?? row.check?.error_code;
        const text = describeItem(row.item, index, data);
        return <li key={row.position}>
          <div><strong>{text.title}</strong><small>{text.subtitle}</small>
            {code && <small className="error-text">{errorMessage(code, t)} · {code}</small>}
            {row.check?.confirmation_needed && !outcome && <small>{t("Kiểm tra tài khoản khi mở Native", "Check the account after Native opens")}</small>}
          </div>
          {outcome ? <StatusPill tone={outcome.status === "dispatched" ? "success" : outcome.status === "failed" ? "danger" : "neutral"}>
            {statusLabel(outcome.status, t)}</StatusPill> : !code && row.check && <Check className="ok-icon" size={16} aria-label={t("Sẵn sàng", "Ready")} />}
        </li>;
      })}
    </ol>
    {problems && !complete && !running && <CheckField value={skip} onChange={setSkip}>{t("Bỏ qua mục đang lỗi", "Skip blocked items")}</CheckField>}
    {!running && ((!complete && warnings) || error === "CONFIRMATION_REQUIRED") && <CheckField value={ack} onChange={setAck}>{t("Tôi sẽ kiểm tra email trong từng ứng dụng native.", "I will check the email in each native application.")}</CheckField>}
    {error && <InlineError code={error} message={errorMessage(error, t)} />}
    <div className="form-footer">
      {running && runId && <button className="button" onClick={() => void api.cancelWorkspace(runId).catch(error => setError(String(error)))}>{t("Hủy mục chưa gửi", "Cancel pending items")}</button>}
      {!running && complete && retryable && runId && <button className="button" disabled={error === "CONFIRMATION_REQUIRED" && !ack}
        onClick={() => void run(true, ack, runId)}><RotateCcw size={15} />{t("Thử lại mục lỗi hoặc đã hủy", "Retry failed or cancelled items")}</button>}
      {!running && !complete && plan && <button className="button primary" disabled={(Boolean(problems) && !skip) || (Boolean(warnings) && !ack)}
        onClick={() => void run(skip, ack, null)}><Play size={15} />{t("Mở các mục sẵn sàng", "Launch ready items")}</button>}
      {!running && complete && <button className="button primary" onClick={close}>{t("Xong", "Done")}</button>}
    </div>
  </Modal>;
}
