import type { Account, Dashboard, Engine, Identity, Language, Mode, Service, WorkspaceItem } from "./types";

export type Translate = (vi: string, en: string) => string;
export const translator = (language: Language): Translate => (vi, en) => language === "vi" ? vi : en;
export const engineName = (engine: Engine) => engine === "chrome" ? "Google Chrome" : "Microsoft Edge";
export const modeName = (mode: Mode) => ({ web: "Web", window: "Web Window", native: "Native" })[mode];

export function normalized(value: string): string {
  return value.toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "").replaceAll("đ", "d");
}

export function matches(query: string, values: string[]): boolean {
  const haystack = normalized(values.join(" "));
  return normalized(query).trim().split(/\s+/).every(token => haystack.includes(token));
}

export function displayEmail(account: Account, privateMode: boolean, identity?: Identity): string {
  return privateMode ? "••••••@••••••" : identity?.expected_email ?? account.email;
}

export function formatDate(iso: string, language: Language, dateOnly = false): string {
  const locale = language === "vi" ? "vi-VN" : "en-US";
  const date = new Date(dateOnly ? `${iso}T00:00:00` : iso);
  if (!Number.isFinite(date.getTime())) return iso;
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", ...(!dateOnly && { timeStyle: "short" }) }).format(date);
}

export function identityIndex(data: Dashboard) {
  const index = new Map<string, { account: Account; identity: Identity; service: Service }>();
  const services = new Map(data.services.map(service => [service.id, service]));
  for (const account of data.accounts) {
    for (const identity of account.identities) {
      const service = services.get(identity.service_id);
      if (service) index.set(identity.id, { account, identity, service });
    }
  }
  return index;
}

export function describeItem(item: WorkspaceItem, index: ReturnType<typeof identityIndex>, data: Dashboard) {
  const target = index.get(item.identity_id);
  const environment = data.environments.find(environment => environment.id === item.environment_id);
  return {
    title: [target?.service.name, target?.account.display_name, modeName(item.mode)].filter(Boolean).join(" · "),
    subtitle: target
      ? [displayEmail(target.account, data.settings.privacy, target.identity),
          item.mode === "native" ? environment?.label : engineName(target.account.profile.engine)].filter(Boolean).join(" · ")
      : item.identity_id,
  };
}

export function errorMessage(code: unknown, t: Translate): string {
  const messages: Record<string, string> = {
    DESKTOP_REQUIRED: t("Hãy mở AAM Desktop để sử dụng dữ liệu trên máy.", "Open AAM Desktop to access local data."),
    INVALID_INPUT: t("Kiểm tra lại các trường đã nhập.", "Check the values you entered."),
    DUPLICATE_ALIAS: t("Alias này đã được dùng.", "This alias is already in use."),
    DUPLICATE_EMAIL: t("Email đã có trong danh mục. Hãy xác nhận nếu bạn muốn dùng chung email.", "This email already exists. Confirm if you want to share it."),
    NOT_FOUND: t("Mục này không còn trong danh mục.", "This item is no longer in the catalog."),
    INACTIVE: t("Tài khoản đã lưu trữ hoặc dịch vụ đã tắt.", "The account is archived or the service is disabled."),
    BROWSER_NOT_FOUND: t("Không tìm thấy trình duyệt đã chọn. Hãy kiểm tra trong Cài đặt.", "The selected browser is unavailable. Check Settings."),
    PROFILE_ENGINE_MISMATCH: t("Hồ sơ vừa thay đổi. Hãy mở lại yêu cầu.", "The profile changed. Start a new request."),
    PROFILE_PATH_INVALID: t("AAM không truy cập được thư mục hồ sơ an toàn.", "AAM could not access a safe profile directory."),
    PROFILE_IN_USE: t("Hãy đóng hẳn trình duyệt này, kể cả tiến trình nền, trước khi xóa.", "Close this browser completely, including background processes, before purging."),
    NATIVE_NOT_INSTALLED: t("Hãy phát hiện, phê duyệt và liên kết ứng dụng trong mục Ứng dụng.", "Detect, approve and bind the app in Apps."),
    NATIVE_BINDING_CONFLICT: t("Dịch vụ đã liên kết với một tài khoản khác trong môi trường này.", "This service is already bound to a different account in this environment."),
    WRONG_WINDOWS_USER: t("Hãy chuyển sang đúng người dùng Windows rồi mở AAM tại đó.", "Switch to the Windows user that owns this binding and open AAM there."),
    UNSUPPORTED_MODE: t("Chế độ này chưa khả dụng cho mục đã chọn.", "This mode is unavailable for the selected item."),
    ACTIVATION_FAILED: t("Windows không gửi được yêu cầu mở ứng dụng.", "Windows could not dispatch the launch request."),
    CONFIRMATION_REQUIRED: t("Hãy xác nhận cảnh báo mở ứng dụng native trước.", "Acknowledge the native launch warning first."),
    WORKSPACE_BLOCKED: t("Workspace có mục cần xử lý. Hãy chạy kiểm tra trước.", "Some workspace items need attention. Review preflight first."),
    WORKSPACE_BUSY: t("Workspace này đang được mở.", "This workspace is already running."),
    IMPORT_INVALID: t("Tệp có dữ liệu sai, trùng hoặc dùng schema chưa hỗ trợ.", "The file contains invalid, duplicate or unsupported metadata."),
    DB_BUSY: t("Dữ liệu đang bận. Hãy thử lại.", "Local data is busy. Try again."),
    SCHEMA_UNSUPPORTED: t("Dữ liệu cần bản AAM mới hơn.", "This data requires a newer version of AAM."),
    DISCOVERY_FAILED: t("Windows chưa trả về danh sách ứng dụng. Hãy làm mới.", "Windows did not return the app inventory. Try refreshing."),
    SHORTCUT_UNAVAILABLE: t("Phím tắt không hợp lệ hoặc đang được ứng dụng khác dùng.", "The shortcut is invalid or in use by another app."),
    INTERRUPTED: t("Yêu cầu đã bị gián đoạn.", "The request was interrupted."),
    UPDATE_BUSY: t("AAM đang xử lý một yêu cầu cập nhật.", "AAM is already processing an update request."),
    UPDATE_CHECK_FAILED: t("Không kiểm tra được bản cập nhật từ GitHub Releases.", "Could not check for updates on GitHub Releases."),
    UPDATE_STALE: t("Hãy kiểm tra lại để chọn phiên bản hiện có.", "Check for updates again to select the current release."),
    UPDATE_DOWNLOAD_FAILED: t("Không tải hoặc xác minh được gói cập nhật.", "Could not download or verify the update package."),
    UPDATE_BACKUP_FAILED: t("Không tạo được bản sao SQLite trước khi cập nhật.", "Could not create the SQLite backup before updating."),
    UPDATE_INSTALL_FAILED: t("Không khởi chạy được bộ cài cập nhật.", "Could not start the update installer."),
    REQUEST_CONFLICT: t("Yêu cầu này đã được sử dụng. Hãy tạo yêu cầu mới.", "This request ID is already in use. Start a new request."),
    STORAGE_UNAVAILABLE: t("Không truy cập được dữ liệu cục bộ.", "Local data is unavailable."),
  };
  return typeof code === "string" && messages[code] ? messages[code] : t("Thao tác chưa hoàn tất.", "The operation could not be completed.");
}

export function statusLabel(status: string, t: Translate): string {
  switch (status) {
    case "requested": return t("Đang gửi", "Sending");
    case "dispatched": return t("Đã gửi yêu cầu mở", "Launch dispatched");
    case "failed": return t("Lỗi", "Failed");
    case "cancelled": return t("Đã hủy", "Cancelled");
    case "interrupted": return t("Bị gián đoạn", "Interrupted");
    default: return status;
  }
}
