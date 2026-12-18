import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import type {
  AccountInput, Activity, Dashboard, Engine, IdentityInput, ImportPreview, Inventory,
  LaunchRequest, Mode, Outcome, Preflight, Profile, PurgePreview, ServiceId, Settings, SubscriptionInput,
  UpdateOffer, UpdateProgress, WorkspaceInput, WorkspacePlan, WorkspaceResult,
} from "./types";

function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (!isTauri()) return Promise.reject("DESKTOP_REQUIRED");
  return invoke<T>(command, args);
}

export const api = {
  dashboard: () => call<Dashboard>("get_dashboard"),
  checkUpdate: () => call<UpdateOffer | null>("check_update"),
  installUpdate: (version: string, progress: (event: UpdateProgress) => void) => {
    const on_progress = new Channel<UpdateProgress>(progress);
    return call<void>("install_update", { version, on_progress });
  },
  createAccount: (input: AccountInput, engine?: Engine, services?: ServiceId[]) => call<string>("create_account", { input, engine, services }),
  updateAccount: (id: string, input: AccountInput) => call<string>("update_account", { id, input }),
  archiveAccount: (id: string, archived: boolean) => call<void>(archived ? "archive_account" : "restore_account", { id }),
  profiles: (id: string) => call<Profile[]>("list_profiles", { id }),
  resetProfile: (id: string, engine: Engine) => call<string>("reset_profile", { id, engine }),
  purgePreview: (id: string) => call<PurgePreview>("purge_preview", { id }),
  purge: (id: string, confirmation_id: string) => call<void>("purge_profile", { id, confirmation_id }),
  identity: (id: string, input: IdentityInput) => call<void>("configure_identity", { id, input }),
  enableIdentity: (id: string) => call<void>("enable_identity", { id }),
  discover: (refresh = false) => call<Inventory>("discover_apps", { refresh }),
  approve: (id: string) => call<string>("approve_installation", { id }),
  approveBrowser: (engine: Engine) => call<boolean>("approve_browser", { engine }),
  bind: (identity_id: string, environment_id: string, installation_id: string) =>
    call<string>("bind_native", { identity_id, environment_id, installation_id }),
  unbind: (id: string) => call<void>("unbind_native", { id }),
  confirm: (identity_id: string, mode: Mode, context_id: string, confirmed: boolean) =>
    call<void>("confirm_identity", { identity_id, mode, context_id, confirmed }),
  preflight: (request: LaunchRequest) => call<Preflight>("preflight_launch", { request }),
  launch: (request: LaunchRequest, acknowledge = false) => call<Outcome>("launch", { request, acknowledge }),
  saveWorkspace: (id: string | null, input: WorkspaceInput) => call<string>("save_workspace", { id, input }),
  deleteWorkspace: (id: string) => call<void>("delete_workspace", { id }),
  preflightWorkspace: (id: string) => call<WorkspacePlan[]>("preflight_workspace", { id }),
  launchWorkspace: (id: string, run_id: string, skip: boolean, acknowledge: boolean, retry: string | null) =>
    call<WorkspaceResult[]>("launch_workspace", { id, run_id, skip, acknowledge, retry }),
  cancelWorkspace: (id: string) => call<void>("cancel_workspace", { id }),
  activity: (limit: number, offset: number) => call<Activity[]>("list_activity", { limit, offset }),
  clearActivity: () => call<void>("clear_activity"),
  settings: (settings: Settings) => call<void>("update_settings", { settings }),
  subscription: (id: string, input: SubscriptionInput | null) => call<void>("save_subscription", { id, input }),
  managePlan: (id: string) => call<void>("open_management", { id }),
  exportMetadata: (csv: boolean, redact: boolean) => call<boolean>("export_metadata", { csv, redact }),
  previewImport: (legacy: boolean, engine: Engine, retain_legacy: boolean) =>
    call<ImportPreview | null>("import_preview", { legacy, engine, retain_legacy }),
  commitImport: (id: string) => call<void>("import_commit", { id }),
  backup: () => call<string>("backup_metadata"),
};

export async function openIdentity(identityId: string, mode: Mode, environmentId: string | null = null, acknowledge = false) {
  const outcome = await api.launch({ request_id: crypto.randomUUID(), identity_id: identityId, mode,
    environment_id: environmentId }, acknowledge);
  if (outcome.error_code) throw outcome.error_code;
  if (outcome.status !== "dispatched") throw "ACTIVATION_FAILED";
}
