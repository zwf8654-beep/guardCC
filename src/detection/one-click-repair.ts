// 前端调用本机助手「一键检测并修复」异步任务的接口层。
// 采用立即返回 taskId + 轮询状态的设计，避免触发 5 秒普通请求超时。

import { helperRequest, helperUrl } from "./local-helper";

export type OneClickRepairDiff = {
  id: string;
  label: string;
  before: string;
  after: string;
  kind: "internal" | "system_timezone";
  applied?: boolean;
};

export type OneClickRepairTask = {
  taskId: string;
  phase: "idle" | "preflight" | "awaiting_confirm" | "applying" | "verifying" | "rolling_back" | "done";
  status:
    | "idle"
    | "running"
    | "unchanged"
    | "needs_confirmation"
    | "needs_authorization"
    | "read_only"
    | "repaired"
    | "rolled_back"
    | "recovery_required"
    | "conflict"
    | "cancelled"
    | "error";
  summary: string;
  canUndo: boolean;
  needsSystemTimezoneConfirm: boolean;
  targetTimezone?: string | null;
  currentSystemTimezone?: string | null;
  diffs: OneClickRepairDiff[];
  externalWarnings: string[];
  logs: Array<{ at: string; message: string }>;
  updatedAt: string;
};

async function repairApiRequest(method: "GET" | "POST", path: string, body?: object): Promise<OneClickRepairTask> {
  const session = method === "POST" ? await helperRequest("/session?tokenOnly=1") : null;
  const response = await fetch(`${helperUrl}${path}`, {
    method,
    headers: {
      "X-CheckCC-Client": "repair-ui",
      ...(session ? { "Content-Type": "application/json", "X-CheckCC-Token": session.token } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? `HTTP ${response.status}`);
  return data as OneClickRepairTask;
}

export function pollOneClickRepair(taskId?: string): Promise<OneClickRepairTask> {
  const query = taskId ? `?taskId=${encodeURIComponent(taskId)}` : "";
  return repairApiRequest("GET", `/one-click-repair${query}`);
}

export function startOneClickRepair(options: {
  action?: "detect" | "start" | "cancel" | "undo" | "recover";
  idempotencyKey?: string;
  confirmSystemTimezone?: boolean;
} = {}): Promise<OneClickRepairTask> {
  return repairApiRequest("POST", "/one-click-repair", {
    action: options.action ?? "start",
    idempotencyKey: options.idempotencyKey,
    confirmSystemTimezone: options.confirmSystemTimezone === true,
  });
}
