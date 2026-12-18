import { useId, useState } from "react";
import { ArrowUpRight, ChevronDown, ShieldCheck } from "lucide-react";
import { api, openIdentity } from "./api";
import { displayEmail, engineName, errorMessage, formatDate, type Translate } from "./model";
import type { Account, Dashboard, Identity, Mode, Service, ServiceActivation } from "./types";
import { InlineError, ServiceIcon, StatusPill } from "./ui";

type SignInMode = "web" | "native";

interface SignInProps {
  account: Account;
  data: Dashboard;
  t: Translate;
  refresh: () => Promise<void>;
  activation: ServiceActivation;
  identityId?: string;
  initialMode?: SignInMode;
}

export function SignInChecklist({ account, data, t, refresh, activation, identityId, initialMode = "web" }: SignInProps) {
  const [expanded, setExpanded] = useState(identityId ? `${identityId}:${initialMode}` : "");
  const entries = data.services.flatMap(service => {
    const identity = account.identities.find(row => row.service_id === service.id);
    if (!identity || account.archived_at) return [];
    if (identityId && (identity.id !== identityId || !identity.enabled)) return [];
    return [{ service, identity, mode: "web" as const, context: account.profile.id, confirmedAt: identity.web_confirmed_at },
      ...(identity.enabled && identity.binding ? [{ service, identity, mode: "native" as const, context: identity.binding.id, confirmedAt: identity.native_confirmed_at }] : [])];
  });
  if (!entries.length) return <p className="notice info">{t("Tài khoản này hiện không có dịch vụ đang bật để đăng nhập.", "This account has no active services to sign in to.")}</p>;
  const enabledEntries = entries.filter(entry => entry.identity.enabled);

  return <div className="sign-in-checklist">
    <p>{t("Đăng nhập trong dịch vụ, rồi quay lại AAM để xác nhận email bạn thấy.", "Sign in directly in the service, then return to AAM to confirm the email you see.")}</p>
    {!identityId && enabledEntries.length > 0 && <p className="sign-in-progress" role="status">{t("Số mục đã xác nhận", "Confirmed")}
      <strong>{enabledEntries.filter(entry => entry.confirmedAt).length}/{enabledEntries.length}</strong></p>}
    <ul className="sign-in-list">{entries.map(entry => {
      const key = `${entry.identity.id}:${entry.mode}`;
      return <SignInRow key={`${key}:${entry.context}:${entry.identity.expected_email ?? account.email}`} {...entry} account={account}
        data={data} t={t} refresh={refresh} activation={activation} quickOpen={!identityId && entry.mode === "web"}
        expanded={expanded === key} toggle={() => setExpanded(expanded === key ? "" : key)} expand={() => setExpanded(key)} />;
    })}</ul>
  </div>;
}

function SignInRow({ account, data, t, refresh, activation, service, identity, mode, context, confirmedAt, quickOpen, expanded, toggle, expand }: SignInProps & {
  service: Service;
  identity: Identity;
  mode: SignInMode;
  context: string;
  confirmedAt: string | null;
  quickOpen: boolean;
  expanded: boolean;
  toggle: () => void;
  expand: () => void;
}) {
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [opened, setOpened] = useState(false);
  const [error, setError] = useState<{ code: string; message?: string } | null>(null);
  const environment = mode === "native" ? data.environments.find(row => row.id === identity.binding?.environment_id) : undefined;
  const available = mode === "web" || environment?.current;
  const label = mode === "native" ? t("Ứng dụng Windows", "Windows app") : "Web";
  const activationState = activation.states.get(identity.id);
  const actionLabel = !identity.enabled ? t("Bật và mở", "Enable and open")
    : activationState === "retry" ? t("Thử mở lại", "Retry opening") : t("Mở", "Open");

  async function run(operation: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try { await operation(); }
    catch (error) { setError({ code: String(error) }); }
    finally { setBusy(false); }
  }

  async function openService() {
    setOpened(false);
    const launchMode: Mode = mode === "web" && identity.preferred_mode === "window" ? "window" : mode;
    await openIdentity(identity.id, launchMode, environment?.id, mode === "native");
    setOpened(true);
    await refresh();
  }

  async function openFromList() {
    if (!identity.enabled || activationState === "retry") {
      setError(null);
      setOpened(false);
      if (await activation.run(identity, (code, message) => setError({ code, message }))) {
        setOpened(true);
        expand();
      }
    } else {
      expand();
      await run(openService);
    }
  }

  async function saveConfirmation(confirmed: boolean) {
    await api.confirm(identity.id, mode, context, confirmed);
    await refresh();
  }

  return <li className="sign-in-row">
    <div className="sign-in-row-header">
      {identity.enabled ? <button className="sign-in-summary" type="button" aria-expanded={expanded} aria-controls={id} onClick={toggle}>
        <ServiceIcon id={service.id} /><strong>{service.name} <small>· {label}</small></strong>
        <StatusPill tone={confirmedAt ? "success" : "neutral"}>{confirmedAt ? t("Đã xác nhận", "Confirmed") : t("Chưa xác nhận", "Unconfirmed")}</StatusPill>
        <ChevronDown size={16} className="sign-in-chevron" aria-hidden="true" />
      </button> : <div className="sign-in-summary">
        <ServiceIcon id={service.id} /><strong>{service.name}</strong>
        <StatusPill tone="neutral">{t("Đã tắt", "Disabled")}</StatusPill>
      </div>}
      {quickOpen && <button className="button small sign-in-open" type="button" disabled={busy || activationState === "pending"}
        aria-label={`${actionLabel} ${service.name}`} onClick={() => void openFromList()}><ArrowUpRight size={15} />{actionLabel}</button>}
    </div>
    {error && <InlineError code={error.code} message={error.message ?? errorMessage(error.code, t)} />}
    <div id={id} hidden={!identity.enabled || !expanded}>
      <div className="sign-in-steps">
        {confirmedAt && <p className="sign-in-date">{t("Bạn xác nhận lần gần nhất vào", "You last confirmed on")} <time dateTime={confirmedAt}>{formatDate(confirmedAt, data.settings.language)}</time></p>}
        {available ? <ol>
          <li>
            <strong>{t("Mở dịch vụ và đăng nhập", "Open the service and sign in")}</strong>
            <p>{mode === "native" ? t("Ứng dụng Windows có thể đang dùng tài khoản khác. Hãy đổi tài khoản ngay trong ứng dụng nếu cần.", "The Windows app may be using another account. Switch accounts inside the app if needed.")
              : t(`AAM sẽ mở ${engineName(account.profile.engine)} bằng hồ sơ của tài khoản này.`, `AAM opens ${engineName(account.profile.engine)} using this account’s browser profile.`)}</p>
            {!quickOpen && <button className={`button small${opened ? "" : " primary"}`} disabled={busy} onClick={() => void run(openService)}><ArrowUpRight size={15} />{t("Mở", "Open")} {service.name}</button>}
            {opened && <p role="status">{t("Đã gửi yêu cầu mở. Khi đã thấy email trong dịch vụ, quay lại bước 2.", "Launch requested. Return to step 2 once you see the email in the service.")}</p>}
          </li>
          <li>
            <strong>{t("Đối chiếu email", "Compare the email")}</strong>
            <p>{t("Nếu email trong dịch vụ khác email bên dưới, hãy đổi tài khoản trong dịch vụ rồi kiểm tra lại.", "If the email in the service differs from the one below, switch accounts in the service and check again.")}</p>
            <p className="sign-in-email">{t("Email cần thấy", "Expected email")} <strong>{displayEmail(account, data.settings.privacy, identity)}</strong>
              {data.settings.privacy && <small>{t("Đang ẩn theo cài đặt riêng tư", "Hidden by privacy settings")}</small>}</p>
            <div className="row-actions wrap">
              <button className={`button small${opened ? " primary" : ""}`} disabled={busy} onClick={() => void run(() => saveConfirmation(true))}>
                <ShieldCheck size={15} />{confirmedAt ? t("Xác nhận lại email", "Confirm email again") : t("Tôi thấy đúng email", "I see the correct email")}</button>
              {confirmedAt && <button className="button small" disabled={busy} onClick={() => void run(() => saveConfirmation(false))}>{t("Xóa xác nhận", "Clear confirmation")}</button>}
            </div>
          </li>
        </ol> : <p className="notice warning">{t("Hãy chuyển sang người dùng Windows được liên kết để mở ứng dụng và xác nhận email.", "Switch to the linked Windows user to open this app and confirm its email.")}</p>}
      </div>
    </div>
  </li>;
}
