import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Layers3, Search } from "lucide-react";
import { api } from "./api";
import { displayEmail, engineName, errorMessage, matches, modeName, type Translate } from "./model";
import { AccountForm } from "./accounts";
import { SignInChecklist } from "./sign-in";
import type { Account, Dashboard, Engine, Identity, Mode, ServiceActivation, ServiceId, Workspace } from "./types";
import { CheckField, Empty, InlineError, Modal, ModeIcon, ServiceIcon } from "./ui";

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

export function Setup({ data, t, refresh, activation, close }: {
  data: Dashboard; t: Translate; refresh: () => Promise<void>; activation: ServiceActivation; close: () => void;
}) {
  const [created, setCreated] = useState<{ id: string; engine: Engine } | null>(null);
  const [services, setServices] = useState<ServiceId[]>(["gmail", "chatgpt", "claude", "antigravity"]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const account = data.accounts.find(row => row.id === created?.id);
  async function loadAccount() {
    setError("");
    try { await refresh(); }
    catch (error) { setError(String(error)); }
  }
  async function finish() {
    if (busy) return;
    setBusy(true); setError("");
    try {
      await api.settings({ ...data.settings, onboarded: true, default_engine: created?.engine ?? data.settings.default_engine });
      await refresh();
      close();
    } catch (error) { setError(String(error)); }
    finally { setBusy(false); }
  }
  return <Modal wide title={t("Thiết lập AAM Desktop", "Set up AAM Desktop")} closeLabel={t("Đóng thiết lập", "Close setup")} onClose={() => void finish()}>
    <ol className="setup-steps">
      <li aria-current={!created ? "step" : undefined}><span>1</span>{t("Thêm tài khoản", "Add account")}</li>
      <li aria-current={created ? "step" : undefined}><span>2</span>{t("Đăng nhập dịch vụ", "Sign in to services")}</li>
    </ol>
    {!created ? <>
      <fieldset className="setup-services"><legend>{t("Dịch vụ muốn dùng", "Services to enable")}</legend>
        {data.services.map(service => <CheckField key={service.id} value={services.includes(service.id)}
          onChange={value => setServices(prior => value ? [...prior, service.id] : prior.filter(id => id !== service.id))}>{service.name}</CheckField>)}</fieldset>
      <AccountForm embedded t={t} defaultEngine={data.settings.default_engine} save={async (input, engine) => {
        const id = await api.createAccount(input, engine, services);
        setCreated({ id, engine });
        await loadAccount();
      }} />
    </> : <>
      {account ? <SignInChecklist account={account} data={data} t={t} refresh={refresh} activation={activation} />
        : error ? <div><button className="button" onClick={() => void loadAccount()}>{t("Tải lại dịch vụ", "Reload services")}</button></div>
          : <p role="status">{t("Đang tải dịch vụ…", "Loading services…")}</p>}
      <p className="setup-note">{t("Bạn có thể hoàn tất phần đăng nhập sau trong mục Tài khoản.", "You can finish signing in later from Accounts.")}</p>
    </>}
    {error && <InlineError code={error} message={errorMessage(error, t)} />}
    <div className="form-footer"><button className="button" disabled={busy} onClick={() => void finish()}>
      {created ? t("Hoàn tất thiết lập", "Finish setup") : t("Thiết lập sau", "Set up later")}</button></div>
  </Modal>;
}
