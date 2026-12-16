// 动态出口识别、只读采样状态机与四态分离模型。
// 纯计算模块，不含 Node 专属 API，前后端与回归测试共用同一份逻辑。
// 严禁内置任何国家、地区、城市、时区或语言作为默认回退值。

import { claudeRegionSupport, normalizeCountryCode } from "./claude-regions.mjs";
import { evaluateExitPolicy, normalizeExitPolicy } from "./exit-policy.mjs";
import { isHostingExit } from "./exit-quality.mjs";

export const DEFAULT_SAMPLE_TTL_MS = 30_000;

/**
 * 计算指定 IANA 时区在给定时刻 `at` 的 UTC 偏移（分钟）。
 * 符号与 JS Date#getTimezoneOffset() 一致：东区为负（UTC+9 → -540），西区为正（UTC-8 → +480）。
 * 始终将 -0 归一化为 0。无效时区返回 null。
 */
export function computeOffsetMinutes(timeZone, at = Date.now()) {
  if (typeof timeZone !== "string" || !timeZone.trim()) return null;
  const zone = timeZone.trim();
  const date = at instanceof Date ? at : new Date(at);
  if (!Number.isFinite(date.getTime())) return null;
  try {
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hour12: false,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    const parts = Object.fromEntries(
      formatter
        .formatToParts(date)
        .filter((part) => part.type !== "literal")
        .map((part) => [part.type, Number(part.value)]),
    );
    const asUTC = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour % 24,
      parts.minute,
      parts.second,
    );
    const utcSec = date.getTime() - date.getMilliseconds();
    const minutes = -Math.round((asUTC - utcSec) / 60000);
    return minutes === 0 ? 0 : minutes;
  } catch {
    return null;
  }
}

export function isValidIanaTimezone(timeZone) {
  return computeOffsetMinutes(timeZone, 0) !== null;
}

function cleanStr(value, maxLen = 128) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, maxLen) : null;
}

/**
 * 统一解析出口观测并生成诊断参考。
 * 绝不把 country-level 时区回退伪装成实测时区；绝不把历史记录当成当前观测。
 */
export function resolveDynamicExit(exit, options = {}) {
  const {
    regionData = {},
    policy: rawPolicy = null,
    context = {},
    previous = null,
    at = context.at ?? exit?.checkedAt ?? Date.now(),
    now = Date.now(),
    ttlMs = context.ttlMs ?? DEFAULT_SAMPLE_TTL_MS,
    platform = context.platform ?? "win32",
    source = exit?.primary?.source ?? "exit-probe",
  } = options;

  const {
    COUNTRY_LANGUAGES = {},
    FALLBACK_COUNTRY_NAMES = {},
    WINDOWS_ZONES = {},
  } = regionData;

  const sampledAtMs = typeof at === "number" ? at : Date.parse(String(at));
  const sampledAt = Number.isFinite(sampledAtMs) ? new Date(sampledAtMs).toISOString() : new Date(now).toISOString();
  const expiresAt = Number.isFinite(sampledAtMs)
    ? new Date(sampledAtMs + ttlMs).toISOString()
    : new Date(now + ttlMs).toISOString();

  const makeBlockedResult = (status, reason, extra = {}) => ({
    status,
    reason,
    forbidApply: true,
    historyIsCurrent: false,
    historyObservation: previous ?? null,
    currentObservation: null,
    diagnosticReference: null,
    usableTimezone: null,
    windowsTimezone: null,
    referenceLocale: null,
    sampledAt,
    expiresAt,
    source,
    ...extra,
  });

  // 1. 探测错误 / 超时
  if (context.lookupError) {
    return makeBlockedResult("pending", `出口探测失败：${context.lookupError}`, {
      error: context.lookupError,
    });
  }

  // 2. 样本已过期
  const ageMs = typeof context.ageMs === "number"
    ? context.ageMs
    : (Number.isFinite(sampledAtMs) ? now - sampledAtMs : 0);
  if (Number.isFinite(ttlMs) && ttlMs > 0 && ageMs > ttlMs) {
    return makeBlockedResult("pending", "出口采样已过期，需要重新采集。");
  }

  // 3. TUN / 显式代理前提检查（禁止静默回落直连）
  if (context.tunRequired && context.tunStatus && context.tunStatus !== "ready") {
    return makeBlockedResult("pending", `虚拟网卡路由状态为 ${context.tunStatus}，尚未就绪。`, {
      directFallback: false,
    });
  }
  if (context.explicitProxy && context.proxyAvailable === false) {
    return makeBlockedResult("blocked", "显式代理不可用，禁止回落直连。", {
      directFallback: false,
    });
  }

  // 4. 已有熔断未解除时保持熔断
  if (context.circuitBreakActive === true) {
    return makeBlockedResult("blocked", "出口熔断仍处于生效状态，禁止自动解除或应用。", {
      circuitBreakPreserved: true,
    });
  }

  // 5. 同路由约束冲突（浏览器侧与客户端侧出口不一致）
  if (context.sameRouteRequired && context.browserObservation && context.clientObservation) {
    const b = context.browserObservation;
    const c = context.clientObservation;
    const mismatch =
      (b.ip && c.ip && b.ip !== c.ip) ||
      (b.countryCode && c.countryCode && b.countryCode !== c.countryCode) ||
      (b.timezone && c.timezone && b.timezone !== c.timezone);
    if (mismatch) {
      return makeBlockedResult("conflict", "浏览器侧与客户端侧出口路由不一致，无法生成统一目标。", {
        unifiedTarget: null,
      });
    }
  }

  // 6. 基础出口字段完整性
  const primary = exit?.primary ?? null;
  if (!primary || typeof primary !== "object") {
    return makeBlockedResult("pending", "未取得出口主观测数据。");
  }
  const ip = cleanStr(primary.ip, 64);
  if (!ip) {
    return makeBlockedResult("pending", "出口观测缺少有效 IP。");
  }
  const countryCode = normalizeCountryCode(primary.countryCode);
  if (!countryCode) {
    return makeBlockedResult("pending", "出口观测缺少有效两位国家/地区码。");
  }

  // 7. 多源国家不一致
  if (exit?.consistentCountry === false) {
    return makeBlockedResult("conflict", "多源出口国家信息冲突，暂停适配。");
  }

  // 8. 地区支持策略校验
  const support = context.regionSupport ?? claudeRegionSupport(countryCode);
  if (support === "unsupported") {
    return makeBlockedResult("blocked", `当前出口地区 (${countryCode}) 不在支持清单内。`);
  }

  // 9. 时区实测与多源冲突校验（严禁使用国家默认时区兜底冒充实测）
  const rawTimezone = cleanStr(primary.timezone, 64);
  if (!rawTimezone) {
    return makeBlockedResult("pending", "出口观测缺少明确 IANA 时区，禁止按国家猜测。", {
      usableTimezone: null,
    });
  }
  const offsetMin = computeOffsetMinutes(rawTimezone, sampledAt);
  if (offsetMin === null) {
    return makeBlockedResult("pending", `出口时区无效：${rawTimezone}`, {
      usableTimezone: null,
    });
  }
  if (context.secondTrustedZone && context.secondTrustedZone !== rawTimezone) {
    return makeBlockedResult("conflict", `多个可信来源返回了不同时区（${rawTimezone} / ${context.secondTrustedZone}）。`, {
      usableTimezone: null,
    });
  }

  // 10. 出口锚定策略校验（只读模式绝不自动绑定锚点）
  const policy = normalizeExitPolicy(rawPolicy ?? {
    mode: context.mode ?? "any",
    anchor: context.anchor ?? null,
  });
  const policyEval = evaluateExitPolicy(policy, {
    ip,
    countryCode,
    region: cleanStr(primary.region ?? primary.regionName, 64),
    city: cleanStr(primary.city, 64),
    org: cleanStr(primary.org ?? primary.asn ?? primary.isp, 128),
  });
  if (!policyEval.allowed) {
    return makeBlockedResult("blocked", policyEval.reason || "当前出口不符合出口锚定策略。", {
      violation: policyEval.violation,
      anchorUnchanged: true,
      anchor: policy.anchor,
    });
  }
  if (policyEval.needsAnchorBind && context.action === "readOnly") {
    return makeBlockedResult("needsAnchor", "已启用锁区策略但尚未绑定锚点，只读检测不会自动绑定。", {
      anchor: null,
      anchorUnchanged: true,
    });
  }

  // 11. 参考语言与平台时区映射校验
  const referenceLocale = Object.hasOwn(context, "referenceLocaleLookup")
    ? context.referenceLocaleLookup
    : (COUNTRY_LANGUAGES[countryCode]?.[0] ?? null);

  const windowsTimezone = Object.hasOwn(context, "windowsZoneLookup")
    ? context.windowsZoneLookup
    : (WINDOWS_ZONES[rawTimezone] ?? null);

  if (!referenceLocale) {
    return makeBlockedResult("unsupportedField", `当前国家 (${countryCode}) 暂无可靠参考语言映射。`, {
      usableTimezone: rawTimezone,
      windowsTimezone,
      referenceLocale: null,
    });
  }
  if (platform === "win32" && !windowsTimezone) {
    return makeBlockedResult("unsupportedField", `当前时区 (${rawTimezone}) 暂无 Windows 时区 ID 映射。`, {
      usableTimezone: rawTimezone,
      windowsTimezone: null,
      referenceLocale,
    });
  }

  const countryName = FALLBACK_COUNTRY_NAMES[countryCode] ?? countryCode;
  const region = cleanStr(primary.region ?? primary.regionName, 64);
  const city = cleanStr(primary.city, 64);
  const asn = cleanStr(primary.asn, 64);
  const org = cleanStr(primary.org, 128);
  const isp = cleanStr(primary.isp, 128);
  const domain = cleanStr(primary.domain, 128);
  const hosting = typeof primary.hosting === "boolean" ? primary.hosting : isHostingExit(primary);

  const currentObservation = {
    ip,
    countryCode,
    countryName,
    region,
    city,
    timezone: rawTimezone,
    offsetMinutes: offsetMin,
    asn,
    org,
    isp,
    domain,
    hosting,
    sampledAt,
    expiresAt,
    source,
  };

  const diagnosticReference = {
    ip,
    countryCode,
    countryName,
    region,
    city,
    timezone: rawTimezone,
    windowsTimezone,
    offsetMinutes: offsetMin,
    referenceLocale,
    language: referenceLocale,
    locale: referenceLocale,
    asn,
    org,
    isp,
    domain,
    hosting,
    sampledAt,
    expiresAt,
    source,
  };

  return {
    status: "ready",
    reason: null,
    forbidApply: false,
    historyIsCurrent: false,
    historyObservation: previous ?? null,
    currentObservation,
    diagnosticReference,
    usableTimezone: rawTimezone,
    windowsTimezone,
    referenceLocale,
    offsetMinutes: offsetMin,
    allowed: true,
    violation: null,
    anchorUnchanged: true,
    needsAnchorBind: policyEval.needsAnchorBind,
    sampledAt,
    expiresAt,
    source,
  };
}

/**
 * 采样与事件时序状态机（只读检测与防乱序/防过期回写）。
 * 追踪 sessionId / runId / sampleId / configVersion / exitGeneration，
 * 确保即使切走再切回同一 IP，旧请求、已取消请求或配置变更前的计划一律作废。
 */
export function createSamplingTracker({ sessionId = "session-1", protectionEnabled = true } = {}) {
  let currentSessionId = sessionId;
  let configVersion = 1;
  let exitGeneration = 0;
  let seq = 0;
  let activeRequestId = null;
  let cancelled = false;
  let enabled = protectionEnabled;
  let applyCount = 0;
  let restartCount = 0;
  let current = null;
  let historyOnly = null;
  let status = "pending";
  let acceptedRequest = null;
  let rejectedPlan = null;
  const discard = [];
  const inFlight = new Map();
  const preparedPlans = new Map();

  function begin(requestId, payload, trigger = "manual") {
    cancelled = false;
    exitGeneration += 1;
    seq += 1;
    activeRequestId = requestId;
    const token = {
      requestId,
      sessionId: currentSessionId,
      runId: `${currentSessionId}-run-${seq}`,
      sampleId: `${currentSessionId}-sample-${seq}`,
      configVersion,
      exitGeneration,
      trigger,
      payload,
    };
    inFlight.set(requestId, token);
    return token;
  }

  function isTokenFresh(token) {
    if (!token) return false;
    if (cancelled) return false;
    if (token.sessionId !== currentSessionId) return false;
    if (token.configVersion !== configVersion) return false;
    if (token.exitGeneration !== exitGeneration) return false;
    if (token.requestId !== activeRequestId) return false;
    return true;
  }

  function resolve(requestId, resolvedValue) {
    const token = inFlight.get(requestId);
    inFlight.delete(requestId);
    if (!isTokenFresh(token)) {
      discard.push(requestId);
      return { accepted: false, discarded: true, token };
    }
    current = resolvedValue !== undefined ? resolvedValue : token.payload;
    status = "ready";
    acceptedRequest = requestId;
    return { accepted: true, discarded: false, token, current };
  }

  function reject(requestId) {
    const token = inFlight.get(requestId);
    inFlight.delete(requestId);
    if (!isTokenFresh(token)) {
      discard.push(requestId);
      return { accepted: false, discarded: true, token };
    }
    status = "pending";
    return { accepted: true, discarded: false, token };
  }

  function cancel() {
    cancelled = true;
    activeRequestId = null;
    exitGeneration += 1;
    current = null;
    status = "pending";
  }

  function stop() {
    enabled = false;
    cancelled = true;
    activeRequestId = null;
    exitGeneration += 1;
    current = null;
    status = "pending";
  }

  function profileChanged() {
    configVersion += 1;
    activeRequestId = null;
  }

  function restart() {
    if (current !== null) historyOnly = current;
    current = null;
    activeRequestId = null;
    exitGeneration += 1;
    currentSessionId = `${currentSessionId}-r${exitGeneration}`;
    status = "pending";
  }

  function firstProbeFailed() {
    current = null;
    status = "pending";
  }

  function planPrepared(requestId) {
    preparedPlans.set(requestId, {
      sessionId: currentSessionId,
      configVersion,
      exitGeneration,
      requestId,
    });
  }

  function tryCommit(requestId) {
    const plan = preparedPlans.get(requestId);
    const valid =
      Boolean(plan) &&
      !cancelled &&
      enabled &&
      plan.sessionId === currentSessionId &&
      plan.configVersion === configVersion &&
      plan.exitGeneration === exitGeneration &&
      acceptedRequest === requestId;
    if (!valid) {
      rejectedPlan = requestId;
      return { committed: false, rejected: true };
    }
    applyCount += 1;
    return { committed: true, rejected: false };
  }

  function wake() {
    if (!enabled) return { restarted: false };
    return { restarted: false };
  }

  function reconnect() {
    if (!enabled) return { restarted: false };
    return { restarted: false };
  }

  function snapshot() {
    return {
      sessionId: currentSessionId,
      configVersion,
      exitGeneration,
      current,
      historyOnly,
      status,
      cancelled,
      protectionEnabled: enabled,
      applyCount,
      restartCount,
      discard: [...discard],
      acceptedRequest,
      rejectedPlan,
    };
  }

  return {
    begin,
    resolve,
    reject,
    cancel,
    stop,
    profileChanged,
    restart,
    firstProbeFailed,
    planPrepared,
    tryCommit,
    wake,
    reconnect,
    snapshot,
  };
}
