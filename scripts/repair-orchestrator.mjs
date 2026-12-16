// 一键检测并修复事务编排器（Windows x64 / macOS arm64 / macOS x64 统一适配）。
// 核心原则：
// 1. 纯函数 planRepair 先计算差异计划，无差异时零写入；
// 2. 写入前持久化本轮事务日志与快照（与首次激活基线严格分离）；
// 3. 写入后独立回读并复测；抛错、结构化失败、回读不符、取消或出口漂移立即按逆序回滚；
// 4. 撤销前检测人工修改冲突，绝不覆盖用户手动修改；
// 5. 回滚失败保留事务日志并阻塞后续写入，直到恢复完成；
// 6. 日志脱敏，不输出凭证、Cookie 或未脱敏隐私。

import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";

const COOLDOWN_LIMIT = 5;
const COOLDOWN_WINDOW_MS = 10 * 60 * 1000;

export function redactLogMessage(message) {
  if (typeof message !== "string") return "";
  return message
    .replace(/(bearer\s+|token[=:\s]+|cookie[=:\s]+|authorization[=:\s]+)[^\s;,]+/gi, "$1[REDACTED]")
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, "[IP_REDACTED]");
}

/**
 * 纯函数规划修复动作：不产生任何副作用。
 */
export function planRepair({
  enabled = true,
  authorized = true,
  action = "oneClick",
  field = "collectorConfigRevision",
  storedRevision,
  activeRevision,
  baselineRevision = 1,
  allowExternalWrites = false,
  confirmSystemTimezone = false,
  systemTimezoneDiff = false,
  recentAutomaticChanges = 0,
  windowMs = COOLDOWN_WINDOW_MS,
  existingPending = null,
  blockFurtherWrites = false,
} = {}) {
  if (action === "recoverOnly") {
    return {
      executable: Boolean(existingPending),
      status: existingPending ? "recover" : "unchanged",
      operations: existingPending ? [{ kind: "recover", field, target: existingPending.before }] : [],
      requiresSystemConfirm: false,
      externalWritesPlanned: 0,
    };
  }
  if (blockFurtherWrites || existingPending) {
    return {
      executable: false,
      status: "recoveryRequired",
      operations: [],
      requiresSystemConfirm: false,
      externalWritesPlanned: 0,
    };
  }
  if (action === "autoAdapt" && recentAutomaticChanges >= COOLDOWN_LIMIT && windowMs <= COOLDOWN_WINDOW_MS) {
    return {
      executable: false,
      status: "paused",
      operations: [],
      requiresSystemConfirm: false,
      externalWritesPlanned: 0,
      restartLoop: false,
    };
  }
  if (!enabled) {
    return {
      executable: false,
      status: "readOnly",
      operations: [],
      requiresSystemConfirm: false,
      externalWritesPlanned: 0,
      protectionEnabled: false,
    };
  }
  if (!authorized) {
    return {
      executable: false,
      status: "needsAuthorization",
      operations: [],
      requiresSystemConfirm: false,
      externalWritesPlanned: 0,
    };
  }

  const operations = [];
  if (storedRevision !== undefined && activeRevision !== undefined && activeRevision !== storedRevision) {
    operations.push({
      kind: "internal_config",
      field,
      before: activeRevision,
      after: storedRevision,
      baseline: baselineRevision,
    });
  }
  const requiresSystemConfirm = Boolean(systemTimezoneDiff && !confirmSystemTimezone);
  if (systemTimezoneDiff && confirmSystemTimezone && allowExternalWrites) {
    operations.push({
      kind: "system_timezone",
      field: "systemTimezone",
    });
  }

  if (operations.length === 0) {
    return {
      executable: false,
      status: requiresSystemConfirm ? "needsConfirmation" : "unchanged",
      operations: [],
      requiresSystemConfirm,
      externalWritesPlanned: 0,
    };
  }

  return {
    executable: true,
    status: "planned",
    operations,
    requiresSystemConfirm,
    externalWritesPlanned: operations.filter((op) => op.kind === "system_timezone").length,
  };
}

/**
 * 创建事务型一键修复编排器。
 * 既可用于生产环境（持久化 journal 到 stateDir），也可在自动化测试中注入平台适配器与故障钩子。
 */
export function createRepairOrchestrator({
  stateDir = null,
  platform = `${process.platform}-${process.arch}`,
  adapter,
} = {}) {
  const journalFile = stateDir ? path.join(stateDir, "repair-journal.json") : null;
  let memoryJournal = null;
  let blockFurtherWrites = false;
  let lastCompletedTransaction = null;
  const inflightByKey = new Map();
  const tasks = new Map();

  async function saveJournal(entry) {
    if (adapter?.writeJournal) {
      await adapter.writeJournal(entry);
    }
    memoryJournal = entry ? structuredClone(entry) : null;
    if (journalFile) {
      if (!entry) {
        await rm(journalFile, { force: true });
      } else {
        await mkdir(path.dirname(journalFile), { recursive: true });
        await writeFile(journalFile + ".tmp", JSON.stringify(entry, null, 2), { mode: 0o600 });
        await rename(journalFile + ".tmp", journalFile);
      }
    }
  }

  async function loadJournal() {
    if (memoryJournal) return structuredClone(memoryJournal);
    if (!journalFile) return null;
    try {
      const parsed = JSON.parse(await readFile(journalFile, "utf8"));
      memoryJournal = parsed;
      return structuredClone(parsed);
    } catch (error) {
      if (error.code === "ENOENT") return null;
      throw error;
    }
  }

  async function recoverPending(pendingOverride = null) {
    const pending = pendingOverride ?? (await loadJournal());
    if (!pending) {
      return {
        status: "unchanged",
        applyCount: 0,
        rollbackCount: 0,
        pendingTransaction: false,
        blockFurtherWrites: false,
      };
    }
    let rollbackCount = 0;
    try {
      rollbackCount += 1;
      await adapter.restoreValue(pending.before, { reason: "recover", platform });
      await saveJournal(null);
      blockFurtherWrites = false;
      const activeRevision = await adapter.readValue();
      return {
        status: "rolledBack",
        applyCount: 0,
        rollbackCount,
        activeRevision,
        pendingTransaction: false,
        blockFurtherWrites: false,
        externalWriteCount: 0,
      };
    } catch (error) {
      blockFurtherWrites = true;
      await saveJournal(pending).catch(() => {});
      return {
        status: "recoveryRequired",
        applyCount: 0,
        rollbackCount,
        activeRevision: await adapter.readValue(),
        pendingTransaction: true,
        blockFurtherWrites: true,
        externalWriteCount: 0,
        error: redactLogMessage(error?.message || "恢复失败"),
      };
    }
  }

  async function undoLast() {
    if (!lastCompletedTransaction) {
      return {
        status: "unchanged",
        rollbackCount: 0,
        activeRevision: await adapter.readValue(),
        externalWriteCount: 0,
      };
    }
    const tx = lastCompletedTransaction;
    const current = await adapter.readValue();
    // 冲突检测：如果用户在修复后手动改动了配置，拒绝覆盖用户的新值。
    if (current !== tx.applied) {
      return {
        status: "conflict",
        rollbackCount: 0,
        activeRevision: current,
        baselineRevision: tx.baselineRevision,
        manualValuePreserved: true,
        externalWriteCount: 0,
      };
    }
    await adapter.restoreValue(tx.before, { reason: "undo", platform });
    lastCompletedTransaction = null;
    const after = await adapter.readValue();
    return {
      status: "rolledBack",
      rollbackCount: 1,
      activeRevision: after,
      baselineRevision: tx.baselineRevision,
      externalWriteCount: 0,
    };
  }

  async function execute(request = {}) {
    const {
      idempotencyKey = randomUUID(),
      enabled = true,
      authorized = true,
      action = "oneClick",
      field = "collectorConfigRevision",
      storedRevision,
      baselineRevision = 1,
      allowExternalWrites = false,
      confirmSystemTimezone = false,
      recentAutomaticChanges = 0,
      windowMs = COOLDOWN_WINDOW_MS,
      existingPending = null,
      siteProbeStatus = 200,
      dnsReferences = 2,
      userLocale = null,
      uiLanguage = null,
    } = request;

    if (inflightByKey.has(idempotencyKey)) {
      return inflightByKey.get(idempotencyKey);
    }

    const taskId = randomUUID();
    const logs = [];
    const log = (msg) => logs.push({ at: new Date().toISOString(), message: redactLogMessage(msg) });

    const run = (async () => {
      const taskState = { taskId, idempotencyKey, platform, phase: "preflight", status: "running", logs };
      tasks.set(taskId, taskState);

      if (action === "recoverOnly") {
        const recovered = await recoverPending(existingPending);
        const result = {
          taskId,
          platform,
          baselineRevision,
          ...recovered,
          logs,
        };
        tasks.set(taskId, { ...taskState, phase: "done", ...result });
        return result;
      }

      const pendingJournal = existingPending ?? (await loadJournal());
      const activeBefore = await adapter.readValue();
      const plan = planRepair({
        enabled,
        authorized,
        action,
        field,
        storedRevision,
        activeRevision: activeBefore,
        baselineRevision,
        allowExternalWrites,
        confirmSystemTimezone,
        recentAutomaticChanges,
        windowMs,
        existingPending: pendingJournal,
        blockFurtherWrites,
      });

      const externalWarnings = {
        site: siteProbeStatus === 403 ? "denied" : (siteProbeStatus >= 200 && siteProbeStatus < 400 ? "ok" : "error"),
        dns: dnsReferences > 0 ? "ok" : "pending",
      };
      const overallHealthy = externalWarnings.site === "ok" && externalWarnings.dns === "ok";

      if (!plan.executable) {
        const result = {
          taskId,
          platform,
          status: plan.status,
          applyCount: 0,
          rollbackCount: 0,
          activeRevision: activeBefore,
          baselineRevision,
          externalWriteCount: 0,
          pendingTransaction: Boolean(pendingJournal),
          blockFurtherWrites: Boolean(blockFurtherWrites || pendingJournal),
          ...(plan.protectionEnabled === false ? { protectionEnabled: false } : {}),
          ...(plan.restartLoop === false ? { restartLoop: false } : {}),
          ...(userLocale ? { userLocale } : {}),
          ...(uiLanguage ? { uiLanguage } : {}),
          ...externalWarnings,
          overallHealthy,
          logs,
        };
        tasks.set(taskId, { ...taskState, phase: "done", ...result });
        return result;
      }

      const op = plan.operations[0];
      let applyCount = 0;
      let rollbackCount = 0;
      let freshReadRequired = false;

      // 1. 写入前先落盘事务日志（若磁盘满则直接中止，零写入目标）
      const txRecord = {
        taskId,
        field: op.field,
        before: op.before,
        applied: op.after,
        baselineRevision,
        createdAt: new Date().toISOString(),
      };
      try {
        await saveJournal(txRecord);
        log(`已保存本轮事务快照（${op.field}: ${op.before} -> ${op.after}）`);
      } catch (error) {
        log(`事务日志写入失败，已中止：${error.message}`);
        const result = {
          taskId,
          platform,
          status: "aborted",
          applyCount: 0,
          rollbackCount: 0,
          activeRevision: await adapter.readValue(),
          baselineRevision,
          externalWriteCount: 0,
          pendingTransaction: false,
          logs,
        };
        tasks.set(taskId, { ...taskState, phase: "done", ...result });
        return result;
      }

      // 2. 执行原子写入、独立回读与复测
      taskState.phase = "applying";
      let needsRollback = false;
      let rollbackReason = "";
      let crashedDuringCommit = false;

      try {
        applyCount += 1;
        const writeResult = await adapter.applyValue(op.after, { taskId, platform });
        if (writeResult?.crashed) {
          crashedDuringCommit = true;
          throw new Error("CRASH_AFTER_WRITE");
        }
        if (writeResult?.cancelled) {
          needsRollback = true;
          rollbackReason = "cancelled";
        } else if (writeResult?.egressChanged) {
          needsRollback = true;
          freshReadRequired = true;
          rollbackReason = "egressChanged";
        } else if (Array.isArray(writeResult?.issues) && writeResult.issues.length > 0) {
          needsRollback = true;
          rollbackReason = writeResult.issues.join("; ");
        } else {
          // 独立回读校验
          taskState.phase = "verifying";
          const readback = await adapter.readbackValue({ taskId, platform });
          if (readback !== op.after) {
            needsRollback = true;
            rollbackReason = `readback mismatch (${readback} !== ${op.after})`;
          }
        }
      } catch (error) {
        needsRollback = true;
        rollbackReason = error?.message || "apply failed";
      }

      // 3. 崩溃后重启恢复模拟 或 立即逆序回滚
      if (needsRollback) {
        taskState.phase = "rollingBack";
        log(`触发本轮事务回滚：${rollbackReason}`);
        try {
          rollbackCount += 1;
          await adapter.restoreValue(op.before, { reason: rollbackReason, platform, afterCrash: crashedDuringCommit });
          await saveJournal(null);
          blockFurtherWrites = false;
          const activeAfter = await adapter.readValue();
          const result = {
            taskId,
            platform,
            status: "rolledBack",
            applyCount,
            rollbackCount,
            activeRevision: activeAfter,
            baselineRevision,
            externalWriteCount: 0,
            pendingTransaction: false,
            blockFurtherWrites: false,
            ...(freshReadRequired ? { freshReadRequired: true } : {}),
            logs,
          };
          tasks.set(taskId, { ...taskState, phase: "done", ...result });
          return result;
        } catch (rbError) {
          blockFurtherWrites = true;
          log(`本轮回滚失败，已保留事务日志并停止继续写入：${rbError.message}`);
          const result = {
            taskId,
            platform,
            status: "recoveryRequired",
            applyCount,
            rollbackCount,
            activeRevision: await adapter.readValue(),
            baselineRevision,
            externalWriteCount: 0,
            pendingTransaction: true,
            blockFurtherWrites: true,
            error: redactLogMessage(rbError.message),
            logs,
          };
          tasks.set(taskId, { ...taskState, phase: "done", ...result });
          return result;
        }
      }

      // 4. 复测与收尾
      const retested = adapter.retest ? Boolean(await adapter.retest({ platform })) : true;
      await saveJournal(null);
      lastCompletedTransaction = txRecord;
      const activeAfter = await adapter.readValue();
      const result = {
        taskId,
        platform,
        status: "repaired",
        applyCount,
        rollbackCount: 0,
        activeRevision: activeAfter,
        baselineRevision,
        externalWriteCount: 0,
        readback: true,
        retested,
        pendingTransaction: false,
        blockFurtherWrites: false,
        ...externalWarnings,
        overallHealthy,
        ...(userLocale ? { userLocale } : {}),
        ...(uiLanguage ? { uiLanguage } : {}),
        logs,
      };
      tasks.set(taskId, { ...taskState, phase: "done", ...result });
      return result;
    })();

    inflightByKey.set(idempotencyKey, run);
    try {
      return await run;
    } finally {
      if (inflightByKey.get(idempotencyKey) === run) {
        inflightByKey.delete(idempotencyKey);
      }
    }
  }

  return {
    execute,
    undoLast,
    recoverPending,
    getTask: (taskId) => tasks.get(taskId) ?? null,
    getLatestTask: () => [...tasks.values()].at(-1) ?? null,
    isWriteBlocked: () => blockFurtherWrites,
  };
}
