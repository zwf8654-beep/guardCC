"use client";
import { useEffect, useRef, useState } from "react";
import type { LocaleCode } from "@/i18n/messages";
import {
  pollOneClickRepair,
  startOneClickRepair,
  type OneClickRepairTask,
} from "@/detection/one-click-repair";

export function OneClickRepairDialog({
  locale,
  onClose,
  onFinished,
}: {
  locale: LocaleCode;
  onClose: () => void;
  onFinished: () => void;
}) {
  const zh = locale.startsWith("zh");
  const text = (cn: string, en: string) => (zh ? cn : en);
  const [task, setTask] = useState<OneClickRepairTask | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const startedRef = useRef(false);

  const isRunning = Boolean(task && task.phase !== "done" && task.phase !== "idle" && task.phase !== "awaiting_confirm");

  const runAction = async (
    action: "detect" | "start" | "cancel" | "undo" | "recover",
    confirmSystemTimezone = false,
  ) => {
    setBusy(true);
    setError("");
    try {
      const next = await startOneClickRepair({
        action,
        idempotencyKey: action === "start" ? `ui-${Date.now()}-${confirmSystemTimezone ? "sys" : "app"}` : undefined,
        confirmSystemTimezone,
      });
      setTask(next);
      if (next.phase === "done") onFinished();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    void runAction("start", false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!task || !isRunning) return;
    let alive = true;
    const timer = setInterval(() => {
      void pollOneClickRepair(task.taskId)
        .then((fresh) => {
          if (!alive) return;
          setTask(fresh);
          if (fresh.phase === "done") onFinished();
        })
        .catch(() => {});
    }, 600);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [task, isRunning, onFinished]);

  const phaseLabel = (phase?: OneClickRepairTask["phase"]) => {
    switch (phase) {
      case "preflight": return text("只读预检中", "Preflight check");
      case "awaiting_confirm": return text("等待确认", "Awaiting confirmation");
      case "applying": return text("正在应用修复", "Applying repair");
      case "verifying": return text("正在回读复检", "Verifying");
      case "rolling_back": return text("正在回滚", "Rolling back");
      case "done": return text("已完成", "Completed");
      default: return text("准备就绪", "Ready");
    }
  };

  return (
    <div className="repair-backdrop" role="dialog" aria-modal="true" aria-labelledby="one-click-repair-title">
      <div className="repair-dialog" style={{ maxWidth: 640 }}>
        <div className="repair-dialog__header">
          <div>
            <h2 id="one-click-repair-title">{text("一键检测并修复", "One-Click Detect & Repair")}</h2>
            <p className="workspace-meta">
              {text("先只读检测与预检，仅自动修复可逆应用内项；涉及系统全局时区修改需您明确确认，并支持撤销本次修改。", "Runs read-only preflight first, auto-fixes reversible app settings only, asks confirmation before system timezone writes, and supports undo.")}
            </p>
          </div>
          <button type="button" className="repair-dialog__close" aria-label={text("关闭", "Close")} onClick={onClose}>×</button>
        </div>

        <div className="repair-dialog__body" style={{ display: "grid", gap: 12 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
            <span className="netcore-pill" data-tone={task?.status === "repaired" || task?.status === "unchanged" ? "ok" : task?.status === "error" || task?.status === "recovery_required" ? "danger" : "muted"}>
              {phaseLabel(task?.phase)}
            </span>
            {isRunning && (
              <button type="button" className="repair-button" disabled={busy} onClick={() => void runAction("cancel")}>
                {text("取消修复", "Cancel")}
              </button>
            )}
          </div>

          {error && (
            <div className="workspace-alert" data-tone="error" role="alert">
              <p>{error}</p>
            </div>
          )}

          {task && (
            <div className="workspace-panel" style={{ padding: 12 }}>
              <p style={{ margin: 0, fontWeight: 500 }}>{task.summary}</p>
            </div>
          )}

          {task && task.diffs.length > 0 && (
            <div className="workspace-panel" style={{ padding: 12 }}>
              <h3 style={{ margin: "0 0 8px", fontSize: 13 }}>{text("变更前后对比", "Before / After Diff")}</h3>
              <div style={{ display: "grid", gap: 8 }}>
                {task.diffs.map((item) => (
                  <div key={item.id} style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 13 }}>
                    <span>{item.label}</span>
                    <span>
                      <span>{item.before}</span>
                      {" → "}
                      <strong>{item.after}</strong>
                      {item.applied ? ` (${text("已应用", "Applied")})` : ""}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {task && task.needsSystemTimezoneConfirm && (
            <div className="workspace-alert" data-tone="warning" role="status">
              <p style={{ margin: "0 0 8px" }}>
                {text(
                  `检测到系统全局时区与出口不一致（${task.currentSystemTimezone ?? "未知"} → ${task.targetTimezone ?? "未知"}）。修改系统时区会影响整机时间显示，请确认是否执行。`,
                  `System timezone differs from exit (${task.currentSystemTimezone ?? "unknown"} → ${task.targetTimezone ?? "unknown"}). Confirm before modifying global system timezone.`,
                )}
              </p>
              <button
                type="button"
                className="repair-button repair-button--primary"
                disabled={busy || isRunning}
                onClick={() => void runAction("start", true)}
              >
                {text("确认修改系统时区并复检", "Confirm System Timezone Update")}
              </button>
            </div>
          )}

          {task && task.externalWarnings.length > 0 && (
            <div className="workspace-alert" data-tone="warning" role="status">
              {task.externalWarnings.map((warn, idx) => (
                <p key={idx} style={{ margin: idx === 0 ? 0 : "4px 0 0" }}>{warn}</p>
              ))}
            </div>
          )}

          {task && task.logs.length > 0 && (
            <details className="workspace-details">
              <summary>{text(`执行日志（已脱敏）· ${task.logs.length}`, `Redacted logs · ${task.logs.length}`)}</summary>
              <ol className="workspace-history" style={{ marginTop: 8 }}>
                {task.logs.map((entry, idx) => (
                  <li key={`${entry.at}-${idx}`}>
                    <time dateTime={entry.at}>{new Date(entry.at).toLocaleTimeString([], { hour12: false })}</time>
                    <span>{entry.message}</span>
                  </li>
                ))}
              </ol>
            </details>
          )}
        </div>

        <div className="repair-dialog__footer" style={{ display: "flex", justifyContent: "space-between", gap: 8, marginTop: 12 }}>
          <div style={{ display: "flex", gap: 8 }}>
            {task?.canUndo && (
              <button
                type="button"
                className="repair-button"
                disabled={busy || isRunning}
                onClick={() => void runAction("undo")}
              >
                {text("撤销本次修改", "Undo this repair")}
              </button>
            )}
            <button
              type="button"
              className="repair-button"
              disabled={busy || isRunning}
              onClick={() => void runAction("start", false)}
            >
              {text("重新检测", "Re-run")}
            </button>
          </div>
          <button type="button" className="repair-button repair-button--primary" onClick={onClose}>
            {text("关闭", "Close")}
          </button>
        </div>
      </div>
    </div>
  );
}
