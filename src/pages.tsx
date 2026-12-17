import { useEffect, useState } from "react";
import { ArrowUpRight, CircleAlert, DatabaseBackup, Download, Globe, History, Monitor, Plus, RefreshCw, ShieldCheck, Smartphone, Trash2, Upload, Wallet } from "lucide-react";
import { api } from "./api";
import { displayEmail, engineName, errorMessage, formatDate, identityIndex, matches, modeName, statusLabel, type Translate } from "./model";
import type { Activity, Dashboard, Engine, ImportPreview, Inventory, Language, Settings, Status, Subscription, SubscriptionInput, Theme } from "./types";
import { CheckField, Empty, Field, InlineError, Modal, PageTitle, Section, ServiceIcon, StatusPill } from "./ui";

type Notice = (message: string) => void;

export function AppsPage({ data, inventory, loading, refresh, t, details }: {
  data: Dashboard; inventory: Inventory | null; loading: boolean; refresh: (force?: boolean) => Promise<void>; t: Translate; details: (id: string) => void;
}) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  async function approve(id: string) {
    setBusy(id); setError("");
    try { await api.approve(id); await refresh(); } catch (error) { setError(String(error)); } finally { setBusy(""); }
  }
  return <>
    <PageTitle title={t("Ứng dụng & môi trường", "Apps & environments")} description={t("Kiểm tra bản cài, phê duyệt và liên kết ứng dụng với tài khoản.", "Find, approve and bind installed apps to accounts.")}
      actions={<button className="button" disabled={loading} onClick={() => void refresh(true)}><RefreshCw size={16} />{loading ? t("Đang phát hiện…", "Detecting…") : t("Làm mới", "Refresh")}</button>} />
    {error && <InlineError code={error} message={errorMessage(error, t)} />}
    <Section title={t("Trình duyệt", "Browsers")}>
      <ul className="item-list compact">{(["edge", "chrome"] as Engine[]).map(engine => <li key={engine}>
        <span className="inline-icon"><Globe size={17} />{engineName(engine)}</span>
        <StatusPill tone={inventory?.browsers.includes(engine) ? "success" : "neutral"}>{inventory?.browsers.includes(engine)
          ? t("Đã phát hiện", "Detected") : inventory ? t("Chưa tìm thấy", "Unavailable") : t("Đang kiểm tra", "Checking")}</StatusPill>
      </li>)}</ul>
    </Section>
    <Section title={t("Ứng dụng Native", "Native apps")} note={t("Hỗ trợ khởi chạy phụ thuộc vào bản cài Windows đã được phê duyệt.", "Launch capability depends on the approved Windows installation.")}>
      {inventory?.native_error && <div className="in-panel"><InlineError code={inventory.native_error} message={errorMessage(inventory.native_error, t)} /></div>}
      <div className="native-list">
        {data.services.filter(service => service.native).map(service => {
          const found = inventory?.candidates.filter(candidate => candidate.service_id === service.id) ?? [];
          const identities = data.accounts.filter(account => !account.archived_at).flatMap(account =>
            account.identities.filter(identity => identity.service_id === service.id).map(identity => ({ account, identity })));
          return <article key={service.id} className="native-row">
            <div className="native-row-heading"><ServiceIcon id={service.id} /><div><h3>{service.name}</h3>
              <p>{found.length ? t("Cần kiểm thử khởi chạy trên bản cài này", "Launch compatibility is unverified for this installation") :
                loading ? t("Đang phát hiện…", "Detecting…") : t("Chưa tìm thấy bản cài chính thức được hỗ trợ", "No supported official installation detected")}</p></div></div>
            {found.map(candidate => <div className="retired-profile" key={candidate.id}>
              <span><strong>{candidate.name} · {candidate.kind === "packaged" ? "MSIX / Store" : "Win32"} · {candidate.version || "—"}</strong><small>{candidate.publisher}</small></span>
              {candidate.approved ? <StatusPill tone="success">{t("Đã phê duyệt", "Approved")}</StatusPill>
                : <button className="button small" disabled={Boolean(busy)} onClick={() => void approve(candidate.id)}><ShieldCheck size={14} />{t("Phê duyệt bản cài", "Approve installation")}</button>}
            </div>)}
            {identities.length > 0 && <div className="row-actions wrap">{identities.map(({ account, identity }) =>
              <button className="button small" key={identity.id} onClick={() => details(identity.id)}>{account.display_name} · {identity.binding ? t("Đã liên kết", "Bound") : t("Thiết lập", "Set up")}</button>)}</div>}
          </article>;
        })}
      </div>
    </Section>
    <Section title={t("Môi trường Windows", "Windows environments")}>
      <ul className="item-list">{data.environments.map(env => <li key={env.id}><span className="inline-icon"><Monitor size={17} />{env.label}</span>
        <StatusPill tone={env.current ? "success" : "neutral"}>{env.current ? t("Người dùng hiện tại", "Current user") : t("Người dùng khác", "Different user")}</StatusPill></li>)}</ul>
      <p className="section-empty">{t("Để dùng tài khoản native khác, dùng Switch user của Windows rồi cài và mở AAM trong phiên đó. Mở đồng thời cùng một ứng dụng native bằng nhiều tài khoản cần môi trường VM được hỗ trợ.", "For a separate native account, use Windows Switch user and set up AAM in that session. Simultaneous native accounts in the same app require a supported VM environment.")}</p>
    </Section>
  </>;
}

export function ActivityPage({ data, t, refresh }: { data: Dashboard; t: Translate; refresh: () => Promise<void> }) {
  const [rows, setRows] = useState<Activity[]>(data.activity);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<Status | "">("");
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState("");
  const [more, setMore] = useState(true);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    void api.activity(100, 0).then(records => { if (live) { setRows(records); setMore(records.length === 100); } })
      .catch(error => { if (live) setError(String(error)); });
    return () => { live = false; };
  }, [data.activity]);
  const filtered = rows.filter(row => (!status || row.status === status) && matches(query, [row.account_name, row.service_id, row.mode, row.error_code ?? ""]));
  async function next() {
    setBusy(true);
    try { const records = await api.activity(100, rows.length); setRows([...rows, ...records]); setMore(records.length === 100); }
    catch (error) { setError(String(error)); } finally { setBusy(false); }
  }
  return <>
    <PageTitle title={t("Nhật ký", "Activity")} description={t("Xem thời gian và kết quả AAM gửi từng yêu cầu mở.", "Review when AAM dispatched each launch request and its result.")}
      actions={<button className="button" onClick={() => setConfirm(true)}><Trash2 size={16} />{t("Xóa nhật ký", "Clear activity")}</button>} />
    {error && <InlineError code={error} message={errorMessage(error, t)} />}
    <Section title={t("Yêu cầu mở", "Launch requests")}>
      <div className="filters">
        <input className="activity-search" value={query} onChange={event => setQuery(event.target.value)} aria-label={t("Lọc nhật ký", "Filter activity")} placeholder={t("Tài khoản, dịch vụ, mã lỗi...", "Account, service, error code...")} />
        <select aria-label={t("Trạng thái", "Status")} value={status} onChange={event => setStatus(event.target.value as typeof status)}><option value="">{t("Mọi trạng thái", "All statuses")}</option>
          {(["requested", "dispatched", "failed", "cancelled", "interrupted"] as Status[]).map(value => <option key={value} value={value}>{statusLabel(value, t)}</option>)}</select>
      </div>
      {filtered.length ? <ul className="item-list activity-list">{filtered.map(row => <li key={row.request_id}>
        <ServiceIcon id={row.service_id} /><div><strong>{row.account_name} · {data.services.find(service => service.id === row.service_id)?.name} · {modeName(row.mode)}</strong>
          <small>{formatDate(row.started_at, data.settings.language)}</small>{row.error_code && <small className="error-text">{errorMessage(row.error_code, t)} · {row.error_code}</small>}</div>
        <StatusPill tone={row.status === "failed" ? "danger" : row.status === "dispatched" ? "success" : "neutral"}>{statusLabel(row.status, t)}</StatusPill>
      </li>)}</ul> : <Empty icon={<History size={24} />} title={t("Không có yêu cầu phù hợp", "No matching requests")} />}
      {more && <div className="in-panel"><button className="button" disabled={busy} onClick={() => void next()}>{t("Tải thêm", "Load more")}</button></div>}
    </Section>
    {confirm && <Modal title={t("Xóa nhật ký", "Clear activity")} closeLabel={t("Đóng", "Close")} onClose={() => setConfirm(false)}>
      <p>{t("Xóa các yêu cầu đã kết thúc và nhật ký kỹ thuật trên máy này?", "Clear completed requests and technical logs on this computer?")}</p>
      <div className="form-footer"><button className="button danger-button" onClick={() => void api.clearActivity().then(refresh).then(() => setConfirm(false)).catch(error => setError(String(error)))}>{t("Xóa nhật ký", "Clear activity")}</button></div>
    </Modal>}
  </>;
}

export function PlansPage({ data, t, refresh, notify }: { data: Dashboard; t: Translate; refresh: () => Promise<void>; notify: Notice }) {
  const [edit, setEdit] = useState<Subscription | "new" | null>(null);
  const [error, setError] = useState("");
  const index = identityIndex(data);
  const usable = [...index.values()].filter(target => !target.account.archived_at && target.identity.enabled);
  return <>
    <PageTitle title={t("Gói dịch vụ", "Subscriptions")} description={t("Theo dõi gói, chi phí và ngày gia hạn đã nhập.", "Track manually entered plans, costs and renewal dates.")}
      actions={<button className="button primary" disabled={!usable.length} onClick={() => setEdit("new")}><Plus size={17} />{t("Thêm gói", "Add plan")}</button>} />
    {error && <InlineError code={error} message={errorMessage(error, t)} />}
    <Section title={t("Gói đã lưu", "Saved plans")}>
      {data.subscriptions.length ? <ul className="item-list plans-list">{data.subscriptions.map(row => {
        const target = index.get(row.identity_id);
        const currency = row.currency;
        const locale = data.settings.language;
        const amount = row.amount_minor === null || currency === null ? null : currencyAmount(row.amount_minor, currency, locale);
        const until = row.renewal_date ? (new Date(`${row.renewal_date}T00:00:00`).getTime() - new Date().setHours(0, 0, 0, 0)) / 86_400_000 : Infinity;
        return <li key={row.identity_id}>
          {target && <ServiceIcon id={target.service.id} />}
          <div className="plan-text"><strong>{row.plan_label}</strong><small>{target && `${target.service.name} · ${target.account.display_name}`}</small>
            {row.renewal_date && <small>{t("Gia hạn", "Renewal")} · {formatDate(row.renewal_date, locale, true)}</small>}{row.note && <small>{row.note}</small>}</div>
          {until >= 0 && until <= 7 && <StatusPill tone="warning">{t("Sắp đến ngày gia hạn", "Renewal approaching")}</StatusPill>}{amount && <strong>{amount}</strong>}
          <div className="row-actions wrap"><button className="button small" onClick={() => setEdit(row)}>{t("Sửa", "Edit")}</button>
            <button className="button small" disabled={Boolean(target?.account.archived_at) || !target?.identity.enabled} onClick={() => void api.managePlan(row.identity_id)
              .then(() => notify(t("Đã gửi yêu cầu mở trang quản lý.", "Management page launch dispatched."))).catch(error => setError(String(error)))}>
              {t("Quản lý", "Manage")}<ArrowUpRight size={13} /></button></div>
        </li>;
      })}</ul> : <Empty icon={<Wallet size={24} />} title={t("Chưa có gói được ghi nhận", "No plans recorded")}
        description={t("Thông tin được nhập thủ công. Không có dữ liệu mức sử dụng.", "Details are entered manually. Usage data is unavailable.")} />}
    </Section>
    {edit && <PlanEditor row={edit === "new" ? undefined : edit} data={data} t={t} close={() => setEdit(null)} refresh={refresh} />}
  </>;
}

function currencyAmount(amount: number, currency: string, language: Language): string {
  const format = new Intl.NumberFormat(language, { style: "currency", currency });
  const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
  return format.format(amount / 10 ** digits);
}

function PlanEditor({ row, data, t, close, refresh }: {
  row?: Subscription; data: Dashboard; t: Translate; close: () => void; refresh: () => Promise<void>;
}) {
  const [id, setId] = useState(row?.identity_id ?? "");
  const [plan, setPlan] = useState(row?.plan_label ?? "");
  const [amount, setAmount] = useState(row?.amount_minor?.toString() ?? "");
  const [currency, setCurrency] = useState(row?.currency ?? "VND");
  const [renewal, setRenewal] = useState(row?.renewal_date ?? "");
  const [note, setNote] = useState(row?.note ?? "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [remove, setRemove] = useState(false);
  const index = identityIndex(data);
  const available = [...index.values()].filter(target => !target.account.archived_at && target.identity.enabled);
  async function save(input: SubscriptionInput | null) {
    setBusy(true); setError("");
    try { await api.subscription(id, input); await refresh(); close(); } catch (error) { setError(String(error)); setBusy(false); }
  }
  return <Modal title={row ? t("Sửa gói dịch vụ", "Edit plan") : t("Thêm gói dịch vụ", "Add plan")} closeLabel={t("Đóng", "Close")} onClose={close}>
    <form className="form" onSubmit={event => { event.preventDefault(); void save({ plan_label: plan, amount_minor: amount ? Number(amount) : null,
      currency: amount ? currency : null, renewal_date: renewal || null, note }); }}>
      {!row && <Field label={t("Danh tính dịch vụ", "Service identity")}><select required value={id} onChange={event => setId(event.target.value)}>
        <option value="">{t("Chọn tài khoản và dịch vụ", "Choose an account and service")}</option>{available
          .filter(target => !data.subscriptions.some(plan => plan.identity_id === target.identity.id)).map(target => <option key={target.identity.id} value={target.identity.id}>
            {target.account.display_name} · {target.service.name} · {displayEmail(target.account, data.settings.privacy, target.identity)}</option>)}</select></Field>}
      <Field label={t("Tên gói", "Plan label")}><input required value={plan} maxLength={80} onChange={event => setPlan(event.target.value)} /></Field>
      <div className="form-grid">
        <Field label={t("Giá (đơn vị nhỏ nhất)", "Price (minor units)")} hint={t("Ví dụ 2000 cho 20 USD.", "For example, 2000 for 20 USD.")}><input type="number" value={amount} min={0} max={1_000_000_000_000} step={1} onChange={event => setAmount(event.target.value)} /></Field>
        <Field label={t("Tiền tệ", "Currency")}><input value={currency} required={Boolean(amount)} maxLength={3} pattern="[A-Za-z]{3}" onChange={event => setCurrency(event.target.value.toUpperCase())} /></Field>
      </div>
      <Field label={t("Ngày gia hạn", "Renewal date")}><input type="date" value={renewal} onChange={event => setRenewal(event.target.value)} /></Field>
      <Field label={t("Ghi chú", "Notes")}><input maxLength={240} value={note} onChange={event => setNote(event.target.value)} /></Field>
      {error && <InlineError code={error} message={errorMessage(error, t)} />}
      {remove && <button type="button" className="button danger-button" disabled={busy} onClick={() => void save(null)}>{t("Xác nhận xóa gói", "Confirm plan deletion")}</button>}
      <div className="form-footer split">{row && <button type="button" className="button small" onClick={() => setRemove(!remove)}><Trash2 size={15} />{t("Xóa gói", "Delete plan")}</button>}
        <button className="button primary" disabled={busy}>{t("Lưu gói", "Save plan")}</button></div>
    </form>
  </Modal>;
}

export function SettingsPage({ data, t, refresh, refreshInventory, notify }: {
  data: Dashboard; t: Translate; refresh: () => Promise<void>; refreshInventory: () => Promise<void>; notify: Notice;
}) {
  const [settings, setSettings] = useState(data.settings);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [redact, setRedact] = useState(false);
  const [legacyEngine, setLegacyEngine] = useState<Engine>(data.settings.default_engine);
  const [retainLegacy, setRetainLegacy] = useState(false);
  const [backup, setBackup] = useState("");
  function update<K extends keyof Settings>(key: K, value: Settings[K]) { setSettings(prior => ({ ...prior, [key]: value })); }
  async function run(action: () => Promise<unknown>) {
    setBusy(true); setError("");
    try { await action(); } catch (error) { setError(String(error)); } finally { setBusy(false); }
  }
  return <>
    <PageTitle title={t("Cài đặt", "Settings")} description={t("Tùy chỉnh trình duyệt, giao diện, phím tắt và dữ liệu cục bộ.", "Configure browsers, appearance, shortcuts and local data.")} />
    {error && <InlineError code={error} message={errorMessage(error, t)} />}
    <form className="settings-form" onSubmit={event => {
      event.preventDefault();
      void run(async () => { await api.settings(settings); await refresh(); notify(t("Đã lưu cài đặt.", "Settings saved.")); });
    }}>
      <div className="grid-cards">
        <Section title={t("Trình duyệt", "Browser")}>
          <div className="form in-panel">
            <Field label={t("Trình duyệt mặc định cho hồ sơ mới", "Default browser for new profiles")}><select value={settings.default_engine}
              onChange={event => update("default_engine", event.target.value as Engine)}><option value="edge">Microsoft Edge</option><option value="chrome">Google Chrome</option></select></Field>
            <button type="button" className="button small" disabled={busy} onClick={() => void run(async () => {
              if (await api.approveBrowser(settings.default_engine)) await refreshInventory();
            })}><Monitor size={15} />{t("Chọn tệp thực thi đã ký", "Choose signed executable")}</button>
            <CheckField value={settings.show_optional_services} onChange={value => update("show_optional_services", value)}>{t("Hiện Gemini và AI Studio trong Tổng quan", "Show Gemini and AI Studio in Overview")}</CheckField>
          </div>
        </Section>
        <Section title={t("Giao diện & riêng tư", "Appearance & privacy")}>
          <div className="form in-panel">
            <div className="form-grid">
              <Field label={t("Giao diện", "Theme")}><select value={settings.theme} onChange={event => update("theme", event.target.value as Theme)}>
                <option value="system">{t("Theo hệ thống", "System")}</option><option value="light">{t("Sáng", "Light")}</option><option value="dark">{t("Tối", "Dark")}</option></select></Field>
              <Field label={t("Ngôn ngữ", "Language")}><select value={settings.language} onChange={event => update("language", event.target.value as Language)}>
                <option value="vi">Tiếng Việt</option><option value="en">English</option></select></Field>
            </div>
            <CheckField value={settings.privacy} onChange={value => update("privacy", value)}>{t("Ẩn email khi trình chiếu", "Mask emails while presenting")}</CheckField>
          </div>
        </Section>
        <Section title={t("Phím tắt & khay hệ thống", "Shortcut & system tray")}>
          <div className="form in-panel">
            <Field label={t("Phím tắt toàn hệ thống", "Global shortcut")} hint={t("Ví dụ Ctrl+Alt+Space. Bỏ trống để tắt.", "For example, Ctrl+Alt+Space. Leave blank to disable.")}>
              <input maxLength={50} value={settings.shortcut} onChange={event => update("shortcut", event.target.value)} /></Field>
            {data.settings.shortcut && !data.shortcut_ready && <p className="notice warning"><CircleAlert size={16} />{t("Phím tắt hiện chưa đăng ký được.", "The current shortcut is unavailable.")}</p>}
            <CheckField value={settings.close_to_tray} onChange={value => update("close_to_tray", value)}>{t("Thu về khay hệ thống khi đóng cửa sổ", "Minimize to the system tray on close")}</CheckField>
          </div>
        </Section>
        <Section title={t("Nhật ký & Workspace", "Activity & workspace")}>
          <div className="form in-panel">
            <div className="form-grid">
              <Field label={t("Số ngày giữ nhật ký", "Activity retention (days)")}><input required type="number" min={1} max={365} value={settings.log_days || ""} onChange={event => update("log_days", Number(event.target.value))} /></Field>
              <Field label={t("Số mục mở đồng thời", "Concurrent launches")}><input required type="number" min={1} max={3} value={settings.concurrency || ""} onChange={event => update("concurrency", Number(event.target.value))} /></Field>
            </div>
            <Field label={t("Nhắc xem lại hồ sơ cũ sau (ngày)", "Review retired profiles after (days)")}><input required type="number" min={1} max={365} value={settings.retention_days || ""} onChange={event => update("retention_days", Number(event.target.value))} /></Field>
          </div>
        </Section>
      </div>
      <div className="form-footer"><button className="button primary" disabled={busy}>{t("Lưu cài đặt", "Save settings")}</button></div>
    </form>
    <Section title={t("Sao lưu và nhập dữ liệu", "Backup and import")}
      note={t("Xuất danh mục hoặc nhập metadata vào một danh mục mới. Phiên đăng nhập do trình duyệt và ứng dụng quản lý.", "Export the catalog or import metadata into a new directory. Browsers and apps manage sign-in sessions.")}>
      <div className="form in-panel">
        <CheckField value={redact} onChange={setRedact}>{t("Ẩn email trong tệp xuất", "Redact email fields in exports")}</CheckField>
        <div className="row-actions wrap">
          <button className="button small" disabled={busy} onClick={() => void run(() => api.exportMetadata(false, redact))}><Download size={15} />{t("Xuất JSON", "Export JSON")}</button>
          <button className="button small" disabled={busy} onClick={() => void run(() => api.exportMetadata(true, redact))}><Download size={15} />{t("Xuất CSV tài khoản", "Export accounts CSV")}</button>
          <button className="button small" disabled={busy} onClick={() => void run(async () => setPreview(await api.previewImport(false, settings.default_engine, false)))}><Upload size={15} />{t("Xem trước tệp nhập", "Preview import")}</button>
          <button className="button small" disabled={busy} onClick={() => void run(async () => setBackup(await api.backup()))}><DatabaseBackup size={15} />{t("Sao lưu SQLite", "Back up SQLite")}</button>
        </div>
        <div className="form-grid"><Field label={t("Số bản sao lưu giữ lại", "Backup copies to keep")}>
          <input type="number" min={1} max={20} value={settings.backup_count || ""} onChange={event => update("backup_count", Number(event.target.value))} />
        </Field><button className="button small align-end" disabled={busy || settings.backup_count < 1 || settings.backup_count > 20}
          onClick={() => void run(async () => {
            await api.settings({ ...data.settings, backup_count: settings.backup_count });
            await refresh(); notify(t("Đã lưu số bản sao lưu.", "Backup retention saved."));
          })}>{t("Lưu số bản", "Save retention")}</button></div>
        {backup && <p className="notice info"><DatabaseBackup size={16} /><span>{t("Đã tạo bản sao trong thư mục backups", "Created a copy in the backups directory")}<code className="error-code">{backup}</code></span></p>}
      </div>
    </Section>
    {data.legacy_available && <Section title={t("Chuyển từ AAM Rust CLI", "Migrate from AAM Rust CLI")}>
      <div className="form in-panel">
        <Field label={t("Trình duyệt từng dùng với profile CLI", "Browser previously used with CLI profiles")}><select value={legacyEngine} onChange={event => setLegacyEngine(event.target.value as Engine)}>
          <option value="edge">Microsoft Edge</option><option value="chrome">Google Chrome</option></select></Field>
        <CheckField value={retainLegacy} onChange={setRetainLegacy}>{t("Giữ thư mục profile CLI tại chỗ. Tôi đã kiểm tra trình duyệt dùng với các hồ sơ này.", "Keep the CLI profile folders in place. I checked which browser these profiles used.")}</CheckField>
        <button className="button small" disabled={busy} onClick={() => void run(async () => setPreview(await api.previewImport(true, legacyEngine, retainLegacy)))}><Upload size={15} />{t("Xem trước migration", "Preview migration")}</button>
      </div>
    </Section>}
    <Section title={t("Cập nhật AAM", "AAM updates")}><p className="section-empty inline-icon"><Smartphone size={16} />{t("Bản cài hiện tại cập nhật thủ công bằng installer mới.", "Update this installation manually with a new installer.")}</p></Section>
    {preview && <Modal title={t("Xem trước dữ liệu nhập", "Import preview")} closeLabel={t("Đóng", "Close")} onClose={() => setPreview(null)}>
      <dl className="definition"><dt>{t("Tài khoản", "Accounts")}</dt><dd>{preview.accounts}</dd><dt>Workspace</dt><dd>{preview.workspaces}</dd>
        {preview.legacy && <><dt>{t("Đã nhập trước đó", "Previously imported")}</dt><dd>{preview.skipped}</dd></>}</dl>
      {preview.legacy_binding_hint && <p className="notice info">{t("Tìm thấy liên kết native từ CLI. Hãy xác nhận lại từng ứng dụng và người dùng Windows trong AAM.", "A CLI native binding was found. Reconfirm each app and Windows user in AAM.")}</p>}
      {error && <InlineError code={error} message={errorMessage(error, t)} />}
      <div className="form-footer"><button className="button primary" disabled={busy} onClick={() => void run(async () => {
        await api.commitImport(preview.id); await refresh(); setPreview(null); notify(t("Đã nhập metadata.", "Metadata imported."));
      })}>{t("Xác nhận nhập", "Confirm import")}</button></div>
    </Modal>}
  </>;
}

