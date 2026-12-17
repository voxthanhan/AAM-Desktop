import { useEffect, useState } from "react";
import { ArrowRight, ArrowUpRight, CircleCheck, Ellipsis, ExternalLink, FolderArchive, Grid2X2, LayoutList, Monitor, Plus, Search, Settings2, ShieldCheck, Star, Users, Zap } from "lucide-react";
import { api } from "./api";
import { displayEmail, engineName, errorMessage, formatDate, matches, modeName, statusLabel, type Translate } from "./model";
import type { Account, AccountInput, Dashboard, Engine, Identity, IdentityInput, Inventory, Mode, Profile, Service, Workspace } from "./types";
import { Avatar, CheckField, Empty, EngineLabel, Field, InlineError, Modal, ModeIcon, PageTitle, Section, ServiceIcon, StatusPill } from "./ui";

export interface AccountActions {
  data: Dashboard;
  inventory: Inventory | null;
  t: Translate;
  edit: (account?: Account) => void;
  details: (id: string) => void;
  launch: (account: Account, identity: Identity, mode: Mode) => void;
  workspace: (workspace: Workspace) => void;
  view: (cards: boolean) => void;
}

function IdentityCell({ account, identity, service, actions }: {
  account: Account; identity: Identity; service: Service; actions: AccountActions;
}) {
  const { t } = actions;
  const context = `${service.name} · ${account.display_name} · ${displayEmail(account, actions.data.settings.privacy, identity)}`;
  const [menu, setMenu] = useState<{ left: number; top?: number; bottom?: number } | null>(null);
  function choose(mode: Mode) {
    setMenu(null);
    if (mode === "native" && !identity.binding) actions.details(identity.id);
    else actions.launch(account, identity, mode);
  }
  if (!identity.enabled) return <button className="plain muted" onClick={() => actions.details(identity.id)}>{t("Đã tắt", "Disabled")}</button>;
  return <div className="cell-control">
    <div className="cell-buttons">
      <button className="launch-button" onClick={() => choose("web")} aria-label={`Web · ${context}`}>Web <ArrowUpRight size={13} /></button>
      {service.native && <button className="native-button" aria-label={`${identity.binding ? "Native" : t("Thiết lập Native", "Set up Native")} · ${context}`}
        title={identity.binding ? `Native · ${context}` : `${t("Thiết lập Native", "Set up Native")} · ${context}`}
        onClick={() => choose("native")}><Zap size={12} />Native</button>}
      <div className="action-menu" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setMenu(null); }}
        onKeyDown={event => { if (event.key === "Escape") { setMenu(null); event.currentTarget.querySelector("button")?.focus(); } }}>
        <button className="more-button" aria-expanded={Boolean(menu)} aria-label={`${t("Chế độ mở", "Launch modes")} · ${context}`}
          onClick={event => {
            const rect = event.currentTarget.getBoundingClientRect();
            setMenu(menu ? null : { left: Math.max(4, Math.min(rect.left, window.innerWidth - 169)),
              ...(window.innerHeight - rect.bottom > 118 ? { top: rect.bottom + 3 } : { bottom: window.innerHeight - rect.top + 3 }) });
          }}><Ellipsis size={16} /></button>
        {menu && <div className="popover" style={menu}>
          <button onClick={() => choose("window")}><Monitor size={15} />Web Window</button>
          {service.native && <button onClick={() => choose("native")}><Zap size={15} />{identity.binding ? "Native" : t("Thiết lập Native", "Set up Native")}</button>}
          <button onClick={() => { setMenu(null); actions.details(identity.id); }}><Settings2 size={15} />{t("Chi tiết", "Details")}</button>
        </div>}
      </div>
    </div>
    {identity.expected_email && <small className="cell-email">{displayEmail(account, actions.data.settings.privacy, identity)}</small>}
    <button className={`confirmation-link ${identity.web_confirmed_at ? "confirmed" : ""}`} onClick={() => actions.details(identity.id)}>
      {identity.web_confirmed_at && <CircleCheck size={12} />}
      {identity.web_confirmed_at ? t("Web đã xác nhận", "Web verified by user") : t("Chưa xác nhận", "Unconfirmed")}
    </button>
  </div>;
}

export function Overview(actions: AccountActions) {
  const { data, inventory, t } = actions;
  const [search, setSearch] = useState("");
  const [group, setGroup] = useState("");
  const [pinned, setPinned] = useState(false);
  const [sort, setSort] = useState<"default" | "reverse" | "email">("default");
  const active = data.accounts.filter(account => !account.archived_at);
  const groups = Array.from(new Set(active.map(account => account.group_name).filter(Boolean))).sort();
  const services = data.services.filter(service => data.settings.show_optional_services || !["gemini", "ai_studio"].includes(service.id));
  const accounts = active.filter(account => (!pinned || account.pinned) && (!group || account.group_name === group) &&
    matches(search, [account.display_name, account.alias, displayEmail(account, data.settings.privacy), account.group_name]));
  const locale = data.settings.language === "vi" ? "vi-VN" : "en";
  const compare = (a: string, b: string) => a.localeCompare(b, locale);
  accounts.sort((a, b) => sort === "email" ? compare(a.email, b.email) :
    sort === "reverse" ? compare(b.display_name, a.display_name) :
      Number(b.pinned) - Number(a.pinned) || compare(a.display_name, b.display_name));
  const pinnedWorkspaces = data.workspaces.filter(workspace => workspace.pinned);
  const unconfirmed = active.filter(account => account.identities.some(identity => identity.enabled && !identity.web_confirmed_at)).length;

  function cells(account: Account, asCard: boolean) {
    return services.map(service => {
      const identity = account.identities.find(identity => identity.service_id === service.id);
      if (!identity) return null;
      const body = <IdentityCell account={account} identity={identity} service={service} actions={actions} />;
      return asCard ? <div className="card-service" key={service.id}>
        <span className="inline-icon"><ServiceIcon id={service.id} />{service.name}</span>{body}
      </div> : <td key={service.id}>{body}</td>;
    });
  }

  function accountLabel(account: Account) {
    return <button className="account-label" onClick={() => actions.edit(account)}>
      <Avatar account={account} /><span className="account-text">
        <strong>{account.display_name}{account.pinned && <Star size={13} className="favorite-star" aria-label={t("Đã ghim", "Pinned")} />}</strong>
        <span className="account-email">{displayEmail(account, data.settings.privacy)}</span>
        <span className="account-meta"><EngineLabel account={account} />{account.group_name && <span className="group-label">{account.group_name}</span>}</span>
      </span>
    </button>;
  }

  return <>
    <PageTitle title={t("Tài khoản & ứng dụng", "Accounts & apps")} description={t("Mở dịch vụ bằng đúng tài khoản và môi trường làm việc.", "Open each service with the intended account and environment.")}
      actions={<button className="button primary" onClick={() => actions.edit()}><Plus size={18} />{t("Thêm tài khoản", "Add account")}</button>} />
    <div className="statistics">
      <div className="stat"><span className="stat-icon blue"><Users size={19} /></span><div><span>{t("Tài khoản đang dùng", "Active accounts")}</span><strong>{active.length}</strong></div></div>
      <div className="stat"><span className="stat-icon violet"><Grid2X2 size={19} /></span><div><span>{t("Ứng dụng native phát hiện", "Native apps detected")}</span><strong>{inventory?.native_error ? "—" : inventory?.candidates.length ?? "—"}</strong></div></div>
      <div className="stat"><span className="stat-icon amber"><ShieldCheck size={19} /></span><div><span>{t("Tài khoản cần xác nhận Web", "Accounts with unconfirmed Web identities")}</span><strong>{unconfirmed}</strong></div></div>
    </div>
    {pinnedWorkspaces.length > 0 && <div className="workspace-strip"><span>{t("Workspace ghim", "Pinned workspaces")}</span>
      {pinnedWorkspaces.map(workspace => <button className="button small" key={workspace.id} onClick={() => actions.workspace(workspace)}><Zap size={14} />{workspace.name}<ArrowRight size={13} /></button>)}</div>}
    <section className="panel directory">
      <div className="directory-heading"><div><h2>{t("Danh mục tài khoản", "Account directory")}</h2><p>{t("Hồ sơ trình duyệt riêng cho từng tài khoản", "An isolated browser profile for each account")}</p></div>
        <div className="segmented" aria-label={t("Chế độ hiển thị", "View mode")}>
          <button aria-pressed={!data.settings.cards} onClick={() => actions.view(false)}><LayoutList size={15} />{t("Ma trận", "Matrix")}</button>
          <button aria-pressed={data.settings.cards} onClick={() => actions.view(true)}><Grid2X2 size={14} />{t("Thẻ", "Cards")}</button>
        </div>
      </div>
      <div className="filters">
        <label className="filter-search"><Search size={16} /><input aria-label={t("Lọc tài khoản", "Filter accounts")} placeholder={t("Lọc tài khoản...", "Filter accounts...")} value={search} onChange={event => setSearch(event.target.value)} /></label>
        <select aria-label={t("Nhóm tài khoản", "Account group")} value={group} onChange={event => setGroup(event.target.value)}>
          <option value="">{t("Tất cả nhóm", "All groups")}</option>{groups.map(group => <option key={group}>{group}</option>)}
        </select>
        <select aria-label={t("Sắp xếp", "Sort")} value={sort} onChange={event => setSort(event.target.value as typeof sort)}>
          <option value="default">{t("Ghim & tên A–Z", "Pinned & name A–Z")}</option><option value="reverse">{t("Tên Z–A", "Name Z–A")}</option>
          {!data.settings.privacy && <option value="email">Email A–Z</option>}
        </select>
        <button className="button small" aria-pressed={pinned} onClick={() => setPinned(!pinned)}><Star size={15} />{t("Đã ghim", "Pinned")}</button>
      </div>
      <div className={data.settings.cards ? "matrix-layout hidden-by-choice" : "matrix-layout"}>
        <div className="matrix-scroll"><table className="matrix">
          <thead><tr><th scope="col">{t("Tài khoản", "Account")}</th>{services.map(service => <th key={service.id} scope="col"><span className="inline-icon"><ServiceIcon id={service.id} />{service.name}</span></th>)}</tr></thead>
          <tbody>{accounts.map(account => <tr key={account.id}><th scope="row">{accountLabel(account)}</th>{cells(account, false)}</tr>)}</tbody>
        </table></div>
      </div>
      {accounts.length ? <div className={data.settings.cards ? "card-layout shown-by-choice" : "card-layout"}>
        {accounts.map(account => <article key={account.id} className="account-card"><header>{accountLabel(account)}</header>{cells(account, true)}</article>)}
      </div> : <Empty icon={<Users size={24} />} title={active.length ? t("Không có tài khoản phù hợp", "No matching accounts") : t("Chưa có tài khoản", "No accounts yet")}
        description={active.length ? t("Thử tìm tên, alias hoặc email khác.", "Try a different name, alias or email.") : t("Thêm tài khoản để tạo hồ sơ trình duyệt riêng và mở các dịch vụ của bạn.", "Add an account to create its browser profile and launch your services.")}
        action={active.length ? <button className="button small" onClick={() => { setSearch(""); setGroup(""); setPinned(false); }}>{t("Xóa bộ lọc", "Reset filters")}</button>
          : <button className="button primary" onClick={() => actions.edit()}><Plus size={17} />{t("Thêm tài khoản đầu tiên", "Add your first account")}</button>} />}
    </section>
    <Section title={t("Hoạt động gần đây", "Recent activity")}>
      {data.activity.length ? <ul className="item-list compact">{data.activity.slice(0, 4).map(row => <li key={row.request_id}>
        <span className="inline-icon"><ServiceIcon id={row.service_id} /><span>{row.account_name} · {data.services.find(service => service.id === row.service_id)?.name} · {modeName(row.mode)}</span></span>
        <StatusPill tone={row.status === "dispatched" ? "success" : row.status === "failed" ? "danger" : "neutral"}>{statusLabel(row.status, t)}</StatusPill>
      </li>)}</ul> : <p className="section-empty">{t("Các yêu cầu mở dịch vụ sẽ xuất hiện ở đây.", "Service launch requests will appear here.")}</p>}
    </Section>
  </>;
}

export function AccountsPage({ data, t, edit }: AccountActions) {
  const [search, setSearch] = useState("");
  const [archived, setArchived] = useState(false);
  const items = data.accounts.filter(account => Boolean(account.archived_at) === archived &&
    matches(search, [account.display_name, account.alias, displayEmail(account, data.settings.privacy), account.group_name]));
  return <>
    <PageTitle title={t("Tài khoản", "Accounts")} description={t("Quản lý danh tính, nhóm và hồ sơ trình duyệt.", "Manage identities, groups and browser profiles.")}
      actions={<button className="button primary" onClick={() => edit()}><Plus size={17} />{t("Thêm tài khoản", "Add account")}</button>} />
    <Section title={t("Danh mục", "Directory")}>
      <div className="filters"><label className="filter-search"><Search size={16} /><input aria-label={t("Tìm tài khoản", "Find account")} value={search}
        placeholder={t("Tìm tài khoản...", "Find account...")} onChange={event => setSearch(event.target.value)} /></label>
      <button className="button small" aria-pressed={archived} onClick={() => setArchived(!archived)}><FolderArchive size={15} />{t("Đã lưu trữ", "Archived")}</button></div>
      {items.length ? <ul className="item-list">{items.map(account => <li key={account.id}>
        <button className="account-label" onClick={() => edit(account)}><Avatar account={account} /><span className="account-text"><strong>{account.display_name}</strong>
          <span className="account-email">{displayEmail(account, data.settings.privacy)}</span></span></button>
        <div className="row-actions">{account.group_name && <span className="group-label">{account.group_name}</span>}<EngineLabel account={account} />
          <button className="button small" onClick={() => edit(account)}>{t("Chi tiết", "Details")}<ArrowRight size={14} /></button></div>
      </li>)}</ul> : <Empty icon={<Users size={24} />} title={t("Không có tài khoản trong danh sách này", "No accounts in this list")} />}
    </Section>
  </>;
}

export function AccountForm({ account, t, defaultEngine, save, embedded = false }: {
  account?: Account; t: Translate; defaultEngine: Engine; save: (input: AccountInput, engine: Engine) => Promise<void>; embedded?: boolean;
}) {
  const [input, setInput] = useState<AccountInput>({
    alias: account?.alias ?? "", display_name: account?.display_name ?? "", email: account?.email ?? "",
    group_name: account?.group_name ?? "", color: account?.color ?? "#2563EB", pinned: account?.pinned ?? false,
    allow_duplicate_email: Boolean(account),
  });
  const [engine, setEngine] = useState(defaultEngine);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  function change<K extends keyof AccountInput>(key: K, value: AccountInput[K]) { setInput(prior => ({ ...prior, [key]: value })); }
  return <form className="form" onSubmit={event => {
    event.preventDefault();
    setBusy(true);
    setError("");
    void save(input, engine).catch(error => setError(String(error))).finally(() => setBusy(false));
  }}>
    <Field label={t("Tên hiển thị", "Display name")}><input data-initial-focus autoFocus required maxLength={80} value={input.display_name} onChange={event => change("display_name", event.target.value)} placeholder={t("Ví dụ Công việc", "For example, Work")} /></Field>
    <Field label="Email"><input type="email" required maxLength={254} value={input.email} onChange={event => {
      const value = event.target.value;
      setInput(prior => ({ ...prior, email: value, allow_duplicate_email: value === account?.email }));
    }} placeholder="you@example.com" /></Field>
    <div className="form-grid">
      <Field label="Alias" hint={t("Chữ, số, dấu gạch ngang hoặc gạch dưới.", "Letters, numbers, hyphens or underscores.")}>
        <input required maxLength={48} pattern="[a-zA-Z0-9_\\-]+" value={input.alias} onChange={event => change("alias", event.target.value)} placeholder="work" /></Field>
      <Field label={t("Nhóm", "Group")}><input maxLength={60} value={input.group_name} onChange={event => change("group_name", event.target.value)} placeholder={t("Không bắt buộc", "Optional")} /></Field>
    </div>
    <div className="form-grid">
      <Field label={t("Màu tài khoản", "Account color")}><input type="color" value={input.color} onChange={event => change("color", event.target.value)} /></Field>
      {!account && <Field label={t("Trình duyệt", "Browser")}><select value={engine} onChange={event => setEngine(event.target.value as Engine)}><option value="edge">Microsoft Edge</option><option value="chrome">Google Chrome</option></select></Field>}
    </div>
    <CheckField value={input.pinned} onChange={value => change("pinned", value)}>{t("Ghim tài khoản vào Tổng quan và khay hệ thống", "Pin this account to Overview and the system tray")}</CheckField>
    {error === "DUPLICATE_EMAIL" && <CheckField value={input.allow_duplicate_email} onChange={value => change("allow_duplicate_email", value)}>{t("Dùng chung email cho nhiều tài khoản", "Use this email for multiple accounts")}</CheckField>}
    {account && input.email.toLowerCase() !== account.email.toLowerCase() && <p className="notice warning">{t("Đổi email dự kiến sẽ đặt lại các xác nhận liên quan. Phiên đăng nhập được quản lý trong dịch vụ.", "Changing the expected email clears affected confirmations. Sign-in sessions are managed in the service.")}</p>}
    {error && <InlineError code={error} message={errorMessage(error, t)} />}
    <div className="form-footer"><button type="submit" className="button primary" disabled={busy}>{busy ? t("Đang lưu…", "Saving…") :
      account ? t("Lưu thay đổi", "Save changes") : embedded ? t("Tạo và tiếp tục", "Create and continue") : t("Tạo tài khoản", "Create account")}</button></div>
  </form>;
}

export function AccountEditor({ account, actions, close, refresh }: {
  account?: Account; actions: AccountActions; close: () => void; refresh: () => Promise<void>;
}) {
  const { data, t } = actions;
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [reset, setReset] = useState(false);
  const [engine, setEngine] = useState<Engine>(account?.profile.engine ?? data.settings.default_engine);
  const [error, setError] = useState("");
  const [purge, setPurge] = useState<{ id: string; path: string; confirmation: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const accountId = account?.id;
  const activeProfile = account?.profile.id;
  useEffect(() => {
    if (!accountId) return;
    let live = true;
    void api.profiles(accountId).then(items => { if (live) setProfiles(items); }).catch(error => { if (live) setError(String(error)); });
    return () => { live = false; };
  }, [accountId, activeProfile]);
  async function run(operation: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try { await operation(); await refresh(); if (accountId) setProfiles(await api.profiles(accountId)); }
    catch (error) { setError(String(error)); }
    finally { setBusy(false); }
  }
  return <Modal drawer title={account ? account.display_name : t("Thêm tài khoản", "Add account")} closeLabel={t("Đóng", "Close")} onClose={close}>
    <AccountForm key={account?.id ?? "new"} account={account} t={t} defaultEngine={data.settings.default_engine} save={async (input, engine) => {
      if (account) await api.updateAccount(account.id, input);
      else await api.createAccount(input, engine);
      await refresh();
      if (!account) close();
    }} />
    {account && <>
      <section className="drawer-section"><h3>{t("Danh tính theo dịch vụ", "Service identities")}</h3><div className="drawer-services">
        {data.services.map(service => { const identity = account.identities.find(item => item.service_id === service.id); return identity && <button
          key={identity.id} className="button small" onClick={() => actions.details(identity.id)}><ServiceIcon id={service.id} />{service.name}<ArrowRight size={13} /></button>; })}
      </div></section>
      <section className="drawer-section"><h3>{t("Hồ sơ trình duyệt", "Browser profile")}</h3>
        <p className="detail-line">{engineName(account.profile.engine)}<code className="break-all">{account.profile.id}</code></p>
        <button className="button small" onClick={() => setReset(!reset)}>{t("Tạo hồ sơ thay thế", "Create replacement profile")}</button>
        {reset && <div className="form inset">
          <p>{t("Hồ sơ hiện tại được lưu để bạn xem xét xóa sau. Đăng nhập lại trong hồ sơ mới.", "The current profile is retained for later review. Sign in again in the new profile.")}</p>
          <Field label={t("Trình duyệt mới", "New browser")}><select value={engine} onChange={event => setEngine(event.target.value as Engine)}><option value="edge">Microsoft Edge</option><option value="chrome">Google Chrome</option></select></Field>
          <button className="button primary" disabled={busy} onClick={() => void run(async () => { await api.resetProfile(account.profile.id, engine); setReset(false); })}>{t("Xác nhận hồ sơ mới", "Confirm new profile")}</button>
        </div>}
        {profiles.filter(profile => profile.lifecycle === "quarantined").map(profile => <div className="retired-profile" key={profile.id}>
          <span><strong>{engineName(profile.engine)}</strong><small>{profile.retired_at && formatDate(profile.retired_at, data.settings.language)}</small>
            {profile.retired_at && Date.now() - Date.parse(profile.retired_at) >= data.settings.retention_days * 86_400_000 && <small>{t("Đến hạn xem lại", "Ready for review")}</small>}</span>
          <button className="button small" disabled={busy} onClick={() => void run(async () => {
            const result = await api.purgePreview(profile.id);
            setPurge({ id: profile.id, path: result.path, confirmation: result.confirmation_id });
          })}>{t("Xem trước khi xóa", "Review purge")}</button>
        </div>)}
      </section>
      <section className="drawer-section"><h3>{t("Lưu trữ tài khoản", "Archive account")}</h3>
        <p>{t("Lưu trữ giữ lại hồ sơ và cho phép khôi phục tài khoản sau.", "Archiving preserves the profile and lets you restore the account later.")}</p>
        <button className="button" disabled={busy} onClick={() => void run(() => api.archiveAccount(account.id, !account.archived_at))}>
          <FolderArchive size={15} />{account.archived_at ? t("Khôi phục", "Restore") : t("Lưu trữ", "Archive")}</button>
      </section>
    </>}
    {error && <InlineError code={error} message={errorMessage(error, t)} />}
    {purge && <Modal title={t("Xóa dữ liệu hồ sơ", "Purge profile data")} closeLabel={t("Đóng", "Close")} onClose={() => setPurge(null)}>
      <p className="notice warning">{t("Hãy đóng hẳn trình duyệt của hồ sơ này. Dữ liệu trong thư mục sau sẽ bị xóa vĩnh viễn.", "Close this profile's browser completely. Data in the following folder will be permanently deleted.")}</p>
      <code className="path-block">{purge.path}</code>
      {error && <InlineError code={error} message={errorMessage(error, t)} />}
      <div className="form-footer"><button className="button danger-button" disabled={busy} onClick={() => void run(async () => {
        try { await api.purge(purge.id, purge.confirmation); }
        catch (error) {
          const next = await api.purgePreview(purge.id).catch(() => null);
          if (next) setPurge({ ...purge, confirmation: next.confirmation_id });
          throw error;
        }
        setPurge(null);
      })}>{t("Xóa vĩnh viễn", "Permanently delete")}</button></div>
    </Modal>}
  </Modal>;
}

export function IdentityEditor({ account, identity, service, actions, close, refresh, apps }: {
  account: Account; identity: Identity; service: Service; actions: AccountActions; close: () => void;
  refresh: () => Promise<void>; apps: () => void;
}) {
  const { t, data, inventory } = actions;
  const [config, setConfig] = useState<IdentityInput>({
    expected_email: identity.expected_email, enabled: identity.enabled,
    preferred_mode: identity.preferred_mode, workspace_label: identity.workspace_label,
  });
  const [installation, setInstallation] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<Mode | null>(null);
  const candidates = inventory?.candidates.filter(item => item.service_id === service.id && item.approved) ?? [];
  const env = data.environments.find(row => row.current);
  const binding = identity.binding;
  const bindingEnvironment = data.environments.find(row => row.id === binding?.environment_id);
  async function run(operation: () => Promise<unknown>) {
    setBusy(true); setError("");
    try { await operation(); await refresh(); } catch (error) { setError(String(error)); } finally { setBusy(false); }
  }
  function confirmation(mode: Mode, date: string | null, id: string) {
    return <div className="confirmation-row"><div><strong>{modeName(mode)}{mode === "web" && " / Web Window"}</strong>
      <p>{date ? `${t("Người dùng xác nhận", "User confirmed")} · ${formatDate(date, data.settings.language)}` : t("Chưa xác nhận", "Unconfirmed")}</p></div>
      <button className="button small" disabled={busy} onClick={() => date
        ? void run(() => api.confirm(identity.id, mode, id, false)) : setConfirm(mode)}>{date ? t("Bỏ xác nhận", "Clear") : t("Xác nhận", "Confirm")}</button>
    </div>;
  }
  return <Modal drawer title={`${service.name} · ${account.display_name}`} closeLabel={t("Đóng", "Close")} onClose={close}>
    <div className="identity-heading"><ServiceIcon id={service.id} /><div><strong>{displayEmail(account, data.settings.privacy, identity)}</strong><p>{engineName(account.profile.engine)} {bindingEnvironment && `· ${bindingEnvironment.label}`}</p></div></div>
    <div className="row-actions wrap">
      {(["web", "window", ...(binding ? ["native"] : [])] as Mode[]).map(mode => <button key={mode} disabled={Boolean(account.archived_at) || !identity.enabled}
        className="button small" onClick={() => actions.launch(account, identity, mode)}><ModeIcon mode={mode} />{modeName(mode)}</button>)}
    </div>
    <section className="drawer-section"><h3>{t("Danh tính dự kiến", "Expected identity")}</h3>
      <form className="form" onSubmit={event => { event.preventDefault(); void run(() => api.identity(identity.id, config)); }}>
        <Field label={t("Email dịch vụ", "Service email")} hint={t("Bỏ trống để dùng email của tài khoản.", "Leave blank to use the account email.")}>
          <input type="email" value={config.expected_email ?? ""} onChange={event => setConfig({ ...config, expected_email: event.target.value || null })} /></Field>
        <Field label="Workspace"><input maxLength={80} value={config.workspace_label} onChange={event => setConfig({ ...config, workspace_label: event.target.value })} /></Field>
        <Field label={t("Chế độ ưu tiên", "Preferred mode")}><select value={config.preferred_mode} onChange={event => setConfig({ ...config, preferred_mode: event.target.value as Mode })}>
          <option value="web">Web</option><option value="window">Web Window</option>{service.native && <option value="native">Native</option>}</select></Field>
        <CheckField value={config.enabled} onChange={value => setConfig({ ...config, enabled: value })}>{t("Bật dịch vụ cho tài khoản này", "Enable this service for this account")}</CheckField>
        <button className="button primary" disabled={busy}>{t("Lưu danh tính", "Save identity")}</button>
      </form>
    </section>
    <section className="drawer-section"><h3>{t("Xác nhận thủ công", "Manual confirmation")}</h3>
      {confirmation("web", identity.web_confirmed_at, account.profile.id)}
      {binding && confirmation("native", identity.native_confirmed_at, binding.id)}
    </section>
    {service.native && <section className="drawer-section"><h3>{t("Liên kết Native", "Native binding")}</h3>
      {binding ? <><p>{bindingEnvironment?.label ?? t("Môi trường khác", "Other environment")}</p>
        <button className="button small" disabled={busy} onClick={() => void run(() => api.unbind(binding.id))}>{t("Gỡ liên kết", "Remove binding")}</button></>
        : <><p>{t("Mỗi dịch vụ dùng một tài khoản cho mỗi người dùng Windows. Đổi tài khoản trong giao diện của ứng dụng.", "Each service uses one account per Windows user. Change accounts in the app’s own interface.")}</p>
          {candidates.length && env ? <form className="form" onSubmit={event => { event.preventDefault(); void run(() => api.bind(identity.id, env.id, installation)); }}>
            <Field label={t("Bản cài đã phê duyệt", "Approved installation")}><select required value={installation} onChange={event => setInstallation(event.target.value)}>
              <option value="">{t("Chọn ứng dụng", "Select application")}</option>{candidates.map(row => <option key={row.id} value={row.id}>{row.name} · {row.version} · {row.kind}</option>)}</select></Field>
            <button className="button" disabled={busy}>{t("Liên kết", "Bind")} · {env.label}</button></form>
          : <button className="button small" onClick={apps}><ExternalLink size={14} />{t("Kiểm tra ứng dụng", "Check apps")}</button>}
        </>}
    </section>}
    {error && <InlineError code={error} message={errorMessage(error, t)} />}
    {confirm && <Modal title={t("Xác nhận danh tính", "Confirm identity")} closeLabel={t("Đóng", "Close")} onClose={() => setConfirm(null)}>
      <p>{t("Hãy kiểm tra email ngay trong dịch vụ rồi xác nhận bạn thấy đúng danh tính bên dưới.", "Check the email in the service before confirming the identity below.")}</p>
      <p className="notice info"><ShieldCheck size={18} />{displayEmail(account, data.settings.privacy, identity)} · {modeName(confirm)}</p>
      {error && <InlineError code={error} message={errorMessage(error, t)} />}
      <div className="form-footer"><button className="button primary" disabled={busy} onClick={() => void run(async () => {
        await api.confirm(identity.id, confirm, confirm === "native" && binding ? binding.id : account.profile.id, true);
        setConfirm(null);
      })}>{t("Tôi đã kiểm tra", "I checked this identity")}</button></div>
    </Modal>}
  </Modal>;
}
