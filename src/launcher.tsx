import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, ArrowUpRight, CircleHelp, Globe, Layers3, Monitor, Search, ShieldCheck, Zap } from "lucide-react";
import { api } from "./api";
import { displayEmail, engineName, matches, modeName, type Translate } from "./model";
import { AccountForm } from "./accounts";
import type { Account, Dashboard, Engine, Identity, Inventory, Mode, ServiceId, Workspace } from "./types";
import { CheckField, Empty, Field, Modal, ModeIcon, ServiceIcon } from "./ui";

type Entry = {
  key: string;
  title: string;
  hint: string;
  search: string[];
  service?: ServiceId;
  mode?: Mode;
  run: () => void;
};

export function Palette({ data, t, launch, workspace, close }: {
  data: Dashboard; t: Translate; launch: (account: Account, identity: Identity, mode: Mode) => void;
  workspace: (workspace: Workspace) => void; close: () => void;
}) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const results = useMemo(() => {
    const entries: Entry[] = [];
    for (const account of data.accounts) {
      if (account.archived_at) continue;
      for (const identity of account.identities.filter(identity => identity.enabled)) {
        const service = data.services.find(service => service.id === identity.service_id);
        if (!service) continue;
        const modes: Mode[] = ["web", "window", ...(identity.binding ? ["native" as const] : [])];
        modes.sort((a, b) => Number(b === identity.preferred_mode) - Number(a === identity.preferred_mode));
        for (const mode of modes) {
          const profile = mode === "native" ? data.environments.find(env => env.id === identity.binding?.environment_id)?.label ?? "Windows" : engineName(account.profile.engine);
          const email = displayEmail(account, data.settings.privacy, identity);
          entries.push({ key: `${identity.id}:${mode}`, title: `${account.display_name} · ${service.name}`,
            hint: `${email} · ${modeName(mode)} · ${profile}`, service: service.id, mode,
            search: [account.display_name, account.alias, email, service.name, modeName(mode), profile, mode === "native" ? "app" : ""],
            run: () => launch(account, identity, mode) });
        }
      }
    }
    const workspaces = data.workspaces.map<Entry>(item => ({ key: item.id, title: item.name,
      hint: `Workspace · ${item.items.length} ${t("mục", "items")}`, search: ["workspace", item.name, item.description], run: () => workspace(item) }));
    return [...workspaces, ...entries].filter(entry => matches(query, entry.search)).slice(0, 40);
  }, [data, query, launch, workspace, t]);
  const resultsRef = useRef<HTMLDivElement>(null);
  useEffect(() => { resultsRef.current?.querySelector(`[data-row="${active}"]`)?.scrollIntoView({ block: "nearest" }); }, [active]);
  function run(entry: Entry | undefined) { if (entry) { close(); entry.run(); } }
  return <Modal wide title={t("Mở nhanh", "Quick launch")} closeLabel={t("Đóng", "Close")} onClose={close}>
    <div className="palette" onKeyDown={event => {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const delta = event.key === "ArrowDown" ? 1 : -1;
        setActive(position => Math.min(results.length - 1, Math.max(0, position + delta)));
      }
      if (event.key === "Enter" && event.target instanceof HTMLInputElement) { event.preventDefault(); run(results[active]); }
    }}>
      <label className="filter-search"><Search size={18} /><input data-initial-focus autoFocus value={query} aria-label={t("Tìm mục mở nhanh", "Find launch target")}
        placeholder={t("Tên, email, dịch vụ hoặc workspace…", "Name, email, service or workspace…")}
        onChange={event => { setQuery(event.target.value); setActive(0); }} /></label>
      <div ref={resultsRef} className="palette-results">{results.length ? results.map((entry, index) => <button
        key={entry.key} data-row={index} className={index === active ? "selected" : ""} onClick={() => run(entry)}>
        {entry.service ? <ServiceIcon id={entry.service} /> : <span className="service-icon"><Layers3 size={15} /></span>}
        <span><strong>{entry.title}</strong><small>{entry.hint}</small></span>
        {entry.mode ? <ModeIcon mode={entry.mode} /> : <ArrowRight size={16} />}
      </button>) : <Empty icon={<Search size={22} />} title={t("Không tìm thấy mục phù hợp", "No matching targets")} />}</div>
      <div className="palette-footer"><span><kbd>↑</kbd> <kbd>↓</kbd> {t("Di chuyển", "Navigate")}</span><span><kbd>Enter</kbd> {t("Mở", "Open")}</span><span><kbd>Esc</kbd> {t("Đóng", "Close")}</span></div>
    </div>
  </Modal>;
}

export function Setup({ data, inventory, t, refresh, close, launch, details }: {
  data: Dashboard; inventory: Inventory | null; t: Translate; refresh: () => Promise<void>; close: () => void;
  launch: (account: Account, identity: Identity, mode: Mode) => void; details: (identity: string) => void;
}) {
  const [step, setStep] = useState(1);
  const [engine, setEngine] = useState<Engine>(data.settings.default_engine);
  const [accountId, setAccountId] = useState("");
  const [services, setServices] = useState<ServiceId[]>(["gmail", "chatgpt", "claude", "antigravity"]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const account = data.accounts.find(row => row.id === accountId);
  async function finish() {
    setBusy(true); setError("");
    try { await api.settings({ ...data.settings, onboarded: true, default_engine: engine }); await refresh(); close(); }
    catch (error) { setError(String(error)); setBusy(false); }
  }
  return <Modal wide title={t("Thiết lập AAM Desktop", "Set up AAM Desktop")} closeLabel={t("Thiết lập sau", "Set up later")} onClose={() => void finish()}>
    <ol className="setup-steps">
      {[t("Kiểm tra máy", "Check installation"), t("Tạo tài khoản", "Add account"), t("Đăng nhập", "Sign in")].map((name, index) =>
        <li key={name} aria-current={index + 1 === step ? "step" : undefined}><span>{index + 1}</span>{name}</li>)}
    </ol>
    {step === 1 && <div className="form">
      <p>{t("Chọn trình duyệt giữ các hồ sơ tách biệt cho AAM.", "Choose the browser that will hold your separate AAM profiles.")}</p>
      <Field label={t("Trình duyệt mặc định", "Default browser")}><select value={engine} onChange={event => setEngine(event.target.value as Engine)}>
        {(["edge", "chrome"] as Engine[]).map(engine => <option key={engine} value={engine}>{engineName(engine)}{inventory?.browsers.includes(engine) ? ` · ${t("Đã phát hiện", "Detected")}` : ""}</option>)}
      </select></Field>
      <div className="setup-inventory">
        <span className="inline-icon"><Globe size={17} />{inventory ? `${inventory.browsers.length} ${t("trình duyệt", "browsers")}` : t("Đang kiểm tra…", "Checking…")}</span>
        <span className="inline-icon"><Zap size={17} />{inventory?.native_error ? t("Danh sách Native chưa khả dụng", "Native inventory unavailable") : inventory ? `${inventory.candidates.length} ${t("ứng dụng Native", "native apps")}` : t("Đang kiểm tra…", "Checking…")}</span>
        <span className="inline-icon"><Monitor size={17} />{data.environments.some(env => env.current) ? "Windows Local" : t("Cần kiểm tra người dùng Windows", "Windows user unavailable")}</span>
      </div>
      <div className="form-footer split"><button className="button" disabled={busy} onClick={() => void finish()}>{t("Thiết lập sau", "Set up later")}</button>
        <button className="button primary" onClick={() => setStep(2)}>{t("Tiếp tục", "Continue")}<ArrowRight size={16} /></button></div>
    </div>}
    {step === 2 && <>
      <fieldset className="setup-services"><legend>{t("Dịch vụ muốn dùng", "Services to enable")}</legend>
        {data.services.map(service => <CheckField key={service.id} value={services.includes(service.id)}
          onChange={value => setServices(prior => value ? [...prior, service.id] : prior.filter(id => id !== service.id))}>{service.name}</CheckField>)}</fieldset>
      <AccountForm embedded t={t} defaultEngine={engine} save={async (input, selected) => {
        const id = await api.createAccount(input, selected, services);
        setAccountId(id);
        setEngine(selected);
        await refresh();
        setStep(3);
      }} />
    </>}
    {step === 3 && <div className="form">
      <p className="notice info"><ShieldCheck size={19} /><span>{t("Đăng nhập và xử lý 2FA trực tiếp trong dịch vụ, rồi xác nhận email trong AAM.", "Sign in and complete 2FA directly in the service, then confirm your email in AAM.")}</span></p>
      {account && <ul className="item-list compact">{data.services.filter(service => services.includes(service.id)).map(service => {
        const identity = account.identities.find(identity => identity.service_id === service.id);
        return identity && <li key={identity.id}><span className="inline-icon"><ServiceIcon id={service.id} />{service.name}</span>
          <div className="row-actions wrap"><button className="button small" onClick={() => launch(account, identity, "web")}>Web <ArrowUpRight size={14} /></button>
            <button className="button small" onClick={() => details(identity.id)}>{t("Xác nhận", "Confirm")}</button></div></li>;
      })}</ul>}
      <div className="form-footer"><button className="button primary" disabled={busy} onClick={() => void finish()}>{t("Hoàn tất", "Finish")}</button></div>
    </div>}
    {error && <p role="alert" className="notice danger"><CircleHelp size={16} />{error}</p>}
  </Modal>;
}
