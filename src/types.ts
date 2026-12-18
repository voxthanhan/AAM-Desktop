export type Engine = "chrome" | "edge";
export type Mode = "web" | "window" | "native";
export type ServiceId = "gmail" | "chatgpt" | "claude" | "antigravity" | "gemini" | "ai_studio";
export type Language = "vi" | "en";
export type Status = "requested" | "dispatched" | "failed" | "cancelled" | "interrupted";
export type Theme = "system" | "light" | "dark";
export type Page = "overview" | "accounts" | "apps" | "workspaces" | "plans" | "activity" | "settings";

export interface Service {
  id: ServiceId;
  name: string;
  native: boolean;
}

export interface AccountInput {
  alias: string;
  display_name: string;
  email: string;
  group_name: string;
  color: string;
  pinned: boolean;
  allow_duplicate_email: boolean;
}

export interface Profile {
  id: string;
  account_id: string;
  engine: Engine;
  lifecycle: "active" | "quarantined";
  retired_at: string | null;
}

export interface Account extends Omit<AccountInput, "allow_duplicate_email"> {
  id: string;
  archived_at: string | null;
  profile: Profile;
  identities: Identity[];
}

export interface IdentityInput {
  expected_email: string | null;
  workspace_label: string;
  enabled: boolean;
  preferred_mode: Mode;
}

export interface Identity extends IdentityInput {
  id: string;
  account_id: string;
  service_id: ServiceId;
  web_confirmed_at: string | null;
  native_confirmed_at: string | null;
  binding: { id: string; environment_id: string; installation_id: string } | null;
}

export interface ServiceActivation {
  states: ReadonlyMap<string, "pending" | "retry">;
  run: (identity: Identity, reportError?: (code: string, message: string) => void) => Promise<boolean>;
}

export interface Candidate {
  id: string;
  service_id: ServiceId;
  name: string;
  kind: "win32" | "packaged";
  version: string;
  publisher: string;
  approved: boolean;
}

export interface Inventory {
  browsers: Engine[];
  candidates: Candidate[];
  native_error: string | null;
}

export interface Environment {
  id: string;
  label: string;
  current: boolean;
}

export interface WorkspaceItem {
  identity_id: string;
  mode: Mode;
  environment_id: string | null;
}

export interface LaunchRequest extends WorkspaceItem {
  request_id: string;
}

export interface Preflight {
  error_code: string | null;
  confirmation_needed: boolean;
}

export interface Outcome {
  request_id: string;
  status: Status;
  error_code: string | null;
}

export interface Activity extends WorkspaceItem, Outcome {
  service_id: ServiceId;
  account_name: string;
  started_at: string;
}

export interface WorkspaceInput {
  name: string;
  description: string;
  pinned: boolean;
  items: WorkspaceItem[];
}

export interface Workspace extends WorkspaceInput {
  id: string;
}

export interface WorkspacePlan {
  position: number;
  item: WorkspaceItem;
  check: Preflight;
}

export interface WorkspaceResult { position: number; outcome: Outcome }

export interface SubscriptionInput {
  plan_label: string;
  amount_minor: number | null;
  currency: string | null;
  renewal_date: string | null;
  note: string;
}

export interface Subscription extends SubscriptionInput {
  identity_id: string;
}

export interface Settings {
  default_engine: Engine;
  theme: Theme;
  language: Language;
  shortcut: string;
  close_to_tray: boolean;
  privacy: boolean;
  cards: boolean;
  show_optional_services: boolean;
  log_days: number;
  retention_days: number;
  backup_count: number;
  concurrency: number;
  onboarded: boolean;
}

export interface Dashboard {
  app_version: string;
  accounts: Account[];
  services: Service[];
  workspaces: Workspace[];
  subscriptions: Subscription[];
  activity: Activity[];
  environments: Environment[];
  settings: Settings;
  shortcut_ready: boolean;
  legacy_available: boolean;
}

export interface UpdateOffer {
  version: string;
  notes: string | null;
}

export type UpdateProgress =
  | { stage: "downloading"; received: number; total: number | null }
  | { stage: "backing_up" | "installing" };

export interface ImportPreview {
  id: string;
  accounts: number;
  workspaces: number;
  skipped: number;
  legacy: boolean;
  legacy_binding_hint: boolean;
}

export interface PurgePreview {
  confirmation_id: string;
  path: string;
  engine: Engine;
}
