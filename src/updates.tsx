import { useCallback, useEffect, useRef, useState } from "react";
import { Download, RefreshCw } from "lucide-react";
import { api } from "./api";
import { errorMessage, type Translate } from "./model";
import type { UpdateOffer, UpdateProgress } from "./types";
import { InlineError, Section } from "./ui";

export function useUpdates(ready: boolean) {
  const checkedOnStart = useRef(false);
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState(false);
  const [offer, setOffer] = useState<UpdateOffer | null>(null);
  const [progress, setProgress] = useState<UpdateProgress | null>(null);
  const [error, setError] = useState("");

  const check = useCallback(async () => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setChecked(false);
    setOffer(null);
    setError("");
    try {
      setOffer(await api.checkUpdate());
      setChecked(true);
    } catch (reason) {
      setError(String(reason));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (!ready || checkedOnStart.current) return;
    checkedOnStart.current = true;
    void check();
  }, [ready, check]);

  async function install() {
    if (!offer || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    setProgress({ stage: "downloading", received: 0, total: null });
    try {
      await api.installUpdate(offer.version, setProgress);
    } catch (reason) {
      setError(String(reason));
    } finally {
      pending.current = false;
      setProgress(null);
      setBusy(false);
    }
  }

  return { busy, checked, offer, progress, error, check, install };
}

export function UpdatePanel({ updates, version, t }: {
  updates: ReturnType<typeof useUpdates>; version: string; t: Translate;
}) {
  const { busy, checked, offer, progress, error, check, install } = updates;
  const percent = progress?.stage === "downloading" && progress.total
    ? Math.min(100, Math.round(progress.received / progress.total * 100)) : undefined;
  const status = progress?.stage === "downloading"
    ? t("Đang tải gói cập nhật…", "Downloading update…")
    : progress?.stage === "backing_up" ? t("Đang sao lưu SQLite…", "Backing up SQLite…")
    : progress?.stage === "installing" ? t("Đang mở bộ cài…", "Starting the installer…")
    : busy ? t("Đang kiểm tra GitHub Releases…", "Checking GitHub Releases…")
    : offer ? `${t("Có bản cập nhật", "Update available")} ${offer.version}`
    : checked ? t("Bạn đang dùng bản mới nhất.", "You’re on the latest version.") : "";
  return <Section title={t("Cập nhật AAM", "AAM updates")} note={`${t("Phiên bản hiện tại", "Installed version")} · ${version}`}>
    <div className="form in-panel">
      {status && <p role="status">{status}{percent !== undefined ? ` ${percent}%` : ""}</p>}
      {offer?.notes && <p className="whitespace-pre-wrap wrap-anywhere">{offer.notes}</p>}
      {progress && <progress className="w-full" max={100} value={percent}
        aria-label={t("Tiến độ cập nhật", "Update progress")} />}
      {error && <InlineError code={error} message={errorMessage(error, t)} />}
      <div className="row-actions wrap">
        <button className="button small" disabled={busy} onClick={() => void check()}>
          <RefreshCw size={15} />{t("Kiểm tra cập nhật", "Check for updates")}
        </button>
        {offer && error !== "UPDATE_STALE" && <button className="button primary small" disabled={busy} onClick={() => void install()}>
          <Download size={15} />{t("Tải và cài", "Download and install")} {offer.version}
        </button>}
      </div>
      {offer && <small className="muted">{t("AAM sao lưu SQLite rồi khởi động lại sau khi cài.", "AAM backs up SQLite and restarts after installation.")}</small>}
    </div>
  </Section>;
}
