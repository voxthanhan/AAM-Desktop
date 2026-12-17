import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { isTauri } from "@tauri-apps/api/core";
import { CircleHelp, Clock3, Download, LayoutGrid, PanelTop, Search, Settings2, ShieldCheck, Users, Wallet, Layers3, Monitor, X, Check, Command, RefreshCw, ChevronRight } from "lucide-react";
import { api } from "./api";
import { AccountEditor, AccountsPage, IdentityEditor, Overview, type AccountActions } from "./accounts";
import { Palette, Setup } from "./launcher";
import { displayEmail, errorMessage, identityIndex, statusLabel, translator } from "./model";
import { ActivityPage, AppsPage, PlansPage, SettingsPage } from "./pages";
import { Brand, InlineError, Modal } from "./ui";
import { UpdatePanel, useUpdates } from "./updates";
import { WorkspaceEditor, WorkspaceLaunch, WorkspacesPage } from "./workspaces";
import type { Account, Dashboard, Identity, Inventory, LaunchRequest, Mode, Page, Workspace, WorkspaceItem } from "./types";

const nav = [
  { id: "overview", icon: LayoutGrid, vi: "Tổng quan", en: "Overview" },
  { id: "accounts", icon: Users, vi: "Tài khoản", en: "Accounts" },
  { id: "apps", icon: PanelTop, vi: "Ứng dụng", en: "Apps" },
  { id: "workspaces", icon: Layers3, vi: "Workspace", en: "Workspace" },
  { id: "plans", icon: Wallet, vi: "Gói dịch vụ", en: "Subscriptions" },
  { id: "activity", icon: Clock3, vi: "Nhật ký", en: "Activity" },
  { id: "settings", icon: Settings2, vi: "Cài đặt", en: "Settings" },
] as const;

interface Toast { message: string; error?: string }
interface PendingLaunch { request: LaunchRequest; title: string; email: string; environment: string }

export function App() {
  const [data, setData] = useState<Dashboard | null>(null);
  const [inventory, setInventory] = useState<Inventory | null>(null);
  const [scanning, setScanning] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [page, setPage] = useState<Page>("overview");
  const [accountEdit, setAccountEdit] = useState<string | "new" | null>(null);
  const [identityEdit, setIdentityEdit] = useState<string | null>(null);
  const [workspaceEdit, setWorkspaceEdit] = useState<Workspace | "new" | null>(null);
  const [workspaceRun, setWorkspaceRun] = useState<Workspace | null>(null);
  const [pending, setPending] = useState<PendingLaunch | null>(null);
  const [palette, setPalette] = useState(false);
  const [help, setHelp] = useState(false);
  const [setup, setSetup] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const [launchBusy, setLaunchBusy] = useState(false);
  const toastElement = useRef<HTMLDivElement>(null);
  const initialized = useRef(false);
  const dashboardVersion = useRef(0);
  const requesting = useRef(new Set<string>());
  const t = translator(data?.settings.language ?? "vi");
  const updates = useUpdates(Boolean(data) && !setup);

  const refresh = useCallback(async () => {
    const version = ++dashboardVersion.current;
    const next = await api.dashboard();
    if (version !== dashboardVersion.current) return;
    setData(next);
    setLoadError("");
    if (!initialized.current) {
      initialized.current = true;
      if (!next.settings.onboarded && !next.accounts.length) setSetup(true);
    }
  }, []);

  const refreshInventory = useCallback(async (force = false) => {
    setScanning(true);
    try { setInventory(await api.discover(force)); }
    catch (error) { setToast({ message: String(error), error: String(error) }); }
    finally { setScanning(false); }
  }, []);

  useEffect(() => {
    void refresh().then(() => refreshInventory()).catch(error => setLoadError(String(error)));
  }, [refresh, refreshInventory]);

  useEffect(() => {
    const theme = data?.settings.theme ?? "system";
    document.documentElement.dataset.theme = theme;
    document.documentElement.lang = data?.settings.language ?? "vi";
  }, [data?.settings.theme, data?.settings.language]);

  useEffect(() => {
    if (!toast) return;
    toastElement.current?.showPopover?.();
    const timer = window.setTimeout(() => setToast(null), toast.error ? 9500 : 5200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  function notify(message: string) { setToast({ message }); }
  function failure(error: unknown) { setToast({ message: errorMessage(error, t), error: String(error) }); }
  function navigate(next: Page) {
    setPage(next);
    setIdentityEdit(null);
    setAccountEdit(null);
    document.getElementById("content")?.scrollTo({ top: 0 });
  }
  async function doLaunch(request: LaunchRequest, acknowledge: boolean) {
    const outcome = await api.launch(request, acknowledge);
    if (outcome.error_code) failure(outcome.error_code);
    else notify(statusLabel(outcome.status, t));
    await refresh();
  }
  function launch(account: Account, identity: Identity, mode: Mode, requestedEnv?: string | null) {
    if (mode === "native" && !identity.binding) { setIdentityEdit(identity.id); return; }
    const environmentId = mode === "native" ? requestedEnv ?? identity.binding?.environment_id ?? null : null;
    const key = `${identity.id}:${mode}:${environmentId ?? ""}`;
    if (requesting.current.has(key)) return;
    const request = { request_id: crypto.randomUUID(), identity_id: identity.id, mode, environment_id: environmentId };
    requesting.current.add(key);
    void (async () => {
      try {
        if (mode === "native") {
          const plan = await api.preflight(request);
          if (plan.error_code) { failure(plan.error_code); return; }
          if (plan.confirmation_needed) {
            const service = data?.services.find(row => row.id === identity.service_id);
            setPending({ request, title: `${service?.name} · ${account.display_name} · Native`,
              email: displayEmail(account, data?.settings.privacy ?? false, identity),
              environment: data?.environments.find(row => row.id === environmentId)?.label ?? "Windows" });
            return;
          }
        }
        await doLaunch(request, false);
      } catch (error) { failure(error); }
      finally { requesting.current.delete(key); }
    })();
  }
  const latest = useRef({ data, launch, failure });
  latest.current = { data, launch, failure };
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPalette(prior => !prior);
      }
    }
    window.addEventListener("keydown", onKey);
    if (!isTauri()) return () => window.removeEventListener("keydown", onKey);
    const listeners = [
      listen("tray:quick", () => setPalette(true)),
      listen("settings:changed", () => { void refresh().catch(error => latest.current.failure(error)); }),
      listen<string>("tray:workspace", event => {
        const found = latest.current.data?.workspaces.find(row => row.id === event.payload);
        if (found) setWorkspaceRun(found);
      }),
      listen<WorkspaceItem>("tray:launch", event => {
        const current = latest.current.data;
        if (!current) return;
        const target = identityIndex(current).get(event.payload.identity_id);
        if (target) latest.current.launch(target.account, target.identity, event.payload.mode, event.payload.environment_id);
      }),
    ];
    return () => {
      window.removeEventListener("keydown", onKey);
      void Promise.allSettled(listeners).then(results => results.forEach(result => { if (result.status === "fulfilled") result.value(); }));
    };
  }, [refresh]);

  if (!data) return <main className="startup">
    <Brand /><h1>AAM Desktop</h1>
    {loadError ? <><InlineError code={loadError} message={errorMessage(loadError, t)} />
      <button className="button" onClick={() => void refresh().then(() => refreshInventory()).catch(error => setLoadError(String(error)))}><RefreshCw size={16} />{t("Thử lại", "Retry")}</button></>
      : <p role="status">{t("Đang mở danh mục cục bộ…", "Opening the local catalog…")}</p>}
  </main>;

  const actions: AccountActions = {
    data, inventory, t, edit: account => setAccountEdit(account?.id ?? "new"), details: setIdentityEdit,
    launch, workspace: setWorkspaceRun,
    view: cards => { if (cards !== data.settings.cards) void api.settings({ ...data.settings, cards }).then(refresh).catch(failure); },
  };
  const currentPage = nav.find(item => item.id === page) ?? nav[0];
  const identity = identityEdit ? identityIndex(data).get(identityEdit) : undefined;
  const editingAccount = data.accounts.find(row => row.id === accountEdit);

  return <div className="app-shell">
    <aside className="sidebar">
      <button className="brand" onClick={() => navigate("overview")} aria-label={t("AAM Desktop, Tổng quan", "AAM Desktop, Overview")}>
        <Brand /><span><strong>AAM Desktop</strong><small>AI Account Manager</small></span>
      </button>
      <nav aria-label={t("Điều hướng chính", "Main navigation")}>
        {nav.filter(item => item.id !== "settings").map(item => <button key={item.id} onClick={() => navigate(item.id)}
          aria-current={page === item.id ? "page" : undefined} aria-label={t(item.vi, item.en)} title={t(item.vi, item.en)}>
          <item.icon size={18} /><span>{t(item.vi, item.en)}</span>{page === item.id && <ChevronRight size={15} className="nav-arrow" />}</button>)}
      </nav>
      <div className="sidebar-bottom">
        <button onClick={() => navigate("settings")} aria-current={page === "settings" ? "page" : undefined}
          aria-label={t("Cài đặt", "Settings")} title={t("Cài đặt", "Settings")}><Settings2 size={18} /><span>{t("Cài đặt", "Settings")}</span></button>
        <div className="local-card"><ShieldCheck size={18} /><span><strong>{t("Dữ liệu cục bộ", "Local data")}</strong>
          <small>{data.environments.some(env => env.current) ? "Windows Local" : t("Kiểm tra môi trường", "Check environment")}</small></span></div>
      </div>
    </aside>
    <div className="app-main">
      <header className="topbar">
        <div className="breadcrumb"><currentPage.icon size={17} /><span>{t(currentPage.vi, currentPage.en)}</span></div>
        <div className="top-actions"><button className="quick-button" aria-label={t("Mở nhanh", "Quick launch")} onClick={() => setPalette(true)}><Search size={16} />
          <span>{t("Tìm tài khoản, dịch vụ…", "Find accounts, services…")}</span><kbd>Ctrl K</kbd></button>
          {updates.offer && page !== "settings" && <button className="icon-button help-button"
            aria-label={t("Có bản cập nhật", "Update available")} title={`${t("Có bản cập nhật", "Update available")} ${updates.offer.version}`}
            onClick={() => navigate("settings")}><Download size={19} /></button>}
          <button className="icon-button help-button" aria-label={t("Trợ giúp", "Help")} title={t("Trợ giúp", "Help")} onClick={() => setHelp(true)}><CircleHelp size={20} /></button></div>
      </header>
      <main className="content" id="content">
        <div className="content-inner">
          {page === "overview" && <Overview {...actions} />}
          {page === "accounts" && <AccountsPage {...actions} />}
          {page === "apps" && <AppsPage data={data} t={t} inventory={inventory} loading={scanning} refresh={refreshInventory}
            details={setIdentityEdit} />}
          {page === "workspaces" && <WorkspacesPage data={data} t={t} edit={workspace => setWorkspaceEdit(workspace ?? "new")} launch={setWorkspaceRun} />}
          {page === "plans" && <PlansPage data={data} t={t} refresh={refresh} notify={notify} />}
          {page === "activity" && <ActivityPage data={data} t={t} refresh={refresh} />}
          {page === "settings" && <SettingsPage data={data} t={t} refresh={refresh} refreshInventory={() => refreshInventory(true)} notify={notify}
            updatePanel={<UpdatePanel updates={updates} version={data.app_version} t={t} />} />}
        </div>
      </main>
      <footer className="statusbar"><span><Monitor size={13} />{data.environments.some(env => env.current) ? "Windows Local" : t("Chưa có môi trường", "No environment")}</span>
        <span className="footer-shortcut"><Command size={13} />{data.settings.shortcut && data.shortcut_ready ? data.settings.shortcut : "Ctrl+K"}</span><span>AAM {data.app_version}</span></footer>
    </div>
    {setup && <Setup data={data} inventory={inventory} t={t} refresh={refresh} close={() => setSetup(false)} launch={launch} details={setIdentityEdit} />}
    {accountEdit && <AccountEditor key={accountEdit} account={editingAccount} actions={actions} close={() => setAccountEdit(null)} refresh={refresh} />}
    {identity && <IdentityEditor key={identity.identity.id} {...identity} actions={actions} close={() => setIdentityEdit(null)} refresh={refresh} apps={() => navigate("apps")} />}
    {workspaceEdit && <WorkspaceEditor data={data} t={t} workspace={workspaceEdit === "new" ? undefined : workspaceEdit} close={() => setWorkspaceEdit(null)} refresh={refresh} />}
    {workspaceRun && <WorkspaceLaunch key={workspaceRun.id} data={data} t={t} workspace={workspaceRun} close={() => setWorkspaceRun(null)} refresh={refresh} />}
    {palette && <Palette data={data} t={t} launch={launch} workspace={setWorkspaceRun} close={() => setPalette(false)} />}
    {pending && <Modal title={pending.title} closeLabel={t("Đóng", "Close")} onClose={() => { if (!launchBusy) setPending(null); }}>
      <p className="notice warning"><ShieldCheck size={18} /><span>{t("Hãy kiểm tra ứng dụng native đang dùng đúng email. Bạn có thể xác nhận trong chi tiết dịch vụ sau khi mở.", "Check the email inside the native app. You can confirm the identity in service details after opening it.")}</span></p>
      <dl className="definition"><dt>Email</dt><dd>{pending.email}</dd><dt>{t("Môi trường", "Environment")}</dt><dd>{pending.environment}</dd></dl>
      <div className="form-footer"><button className="button primary" disabled={launchBusy} onClick={() => {
        setLaunchBusy(true);
        void doLaunch(pending.request, true).then(() => setPending(null)).catch(failure).finally(() => setLaunchBusy(false));
      }}>{t("Tiếp tục mở Native", "Continue to Native")}</button></div>
    </Modal>}
    {help && <Modal title={t("Trợ giúp AAM", "AAM help")} closeLabel={t("Đóng", "Close")} onClose={() => setHelp(false)}>
      <dl className="definition help-definition"><dt>Web</dt><dd>{t("Mở trong hồ sơ Chrome hoặc Edge riêng của tài khoản.", "Opens in the account’s separate Chrome or Edge profile.")}</dd>
        <dt>Web Window</dt><dd>{t("Mở cửa sổ gọn với cùng hồ sơ Web.", "Opens a compact window using the same Web profile.")}</dd>
        <dt>Native</dt><dd>{t("Mở bản chính thức đã phê duyệt trong môi trường Windows liên kết.", "Opens the approved official app in its bound Windows environment.")}</dd>
        <dt>{t("Mở nhanh", "Quick launch")}</dt><dd>Ctrl+K{data.shortcut_ready && data.settings.shortcut ? ` · ${data.settings.shortcut}` : ""}</dd>
      </dl>
    </Modal>}
    {toast && <div ref={toastElement} popover="manual" className={`toast ${toast.error ? "toast-error" : ""}`} role={toast.error ? "alert" : "status"}>
      {toast.error ? <CircleHelp size={19} /> : <Check size={19} />}<span>{toast.message}{toast.error && <small>{toast.error}</small>}</span>
      <button className="icon-button" onClick={() => setToast(null)} aria-label={t("Đóng thông báo", "Dismiss notification")}><X size={16} /></button></div>}
  </div>;
}
