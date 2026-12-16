// 统一环境评估与独立「配置一致性」评分引擎（无副作用、纯计算）。
// 完整覆盖 49 项检测目录，区分「旧版规则分」与新版「配置一致性」分。
// 严禁把未验证/缺失证据/过期证据判为通过；严禁四舍五入虚报 100 分。

import { computeOffsetMinutes } from "./dynamic-exit.mjs";

export const SIGNAL_CATALOG_49 = Object.freeze([
  { id: "timezone", category: "local_declarative", repairCapability: "confirm_system", required: true },
  { id: "language", category: "local_declarative", repairCapability: "auto_safe", required: true },
  { id: "languageVariant", category: "local_declarative", repairCapability: "auto_safe", required: true },
  { id: "chineseFonts", category: "system_info", repairCapability: "non_repairable", required: false },
  { id: "vendorFonts", category: "system_info", repairCapability: "non_repairable", required: false },
  { id: "domesticBrowser", category: "system_info", repairCapability: "non_repairable", required: false },
  { id: "domesticDevice", category: "system_info", repairCapability: "non_repairable", required: false },
  { id: "locale", category: "local_declarative", repairCapability: "auto_safe", required: true },
  { id: "timezoneOffset", category: "local_declarative", repairCapability: "confirm_system", required: true },
  { id: "emojiStyle", category: "system_info", repairCapability: "non_repairable", required: false },
  { id: "country", category: "network_probe", repairCapability: "manual_network", required: true },
  { id: "proxyCountry", category: "network_probe", repairCapability: "manual_network", required: false },
  { id: "ipv4", category: "network_probe", repairCapability: "manual_network", required: true },
  { id: "browserIpLocation", category: "network_probe", repairCapability: "manual_network", required: false },
  { id: "browserIpOrg", category: "network_probe", repairCapability: "manual_network", required: false },
  { id: "os", category: "system_info", repairCapability: "non_repairable", required: true },
  { id: "claudeReachability", category: "network_probe", repairCapability: "manual_network", required: true },
  { id: "anthropicReachability", category: "network_probe", repairCapability: "manual_network", required: false },
  { id: "claudeTrigger", category: "client_gateway", repairCapability: "manual_network", required: true },
  { id: "claudeLatency", category: "client_gateway", repairCapability: "manual_network", required: false },
  { id: "webrtcSupport", category: "managed_browser", repairCapability: "auto_safe", required: false },
  { id: "webrtcCandidates", category: "managed_browser", repairCapability: "auto_safe", required: false },
  { id: "webrtcLeak", category: "managed_browser", repairCapability: "auto_safe", required: true },
  { id: "webrtcLeakCount", category: "managed_browser", repairCapability: "auto_safe", required: false },
  { id: "webrtcFirstIp", category: "managed_browser", repairCapability: "auto_safe", required: false },
  { id: "webrtcRegion", category: "managed_browser", repairCapability: "manual_network", required: false },
  { id: "webrtcConsistency", category: "managed_browser", repairCapability: "manual_network", required: false },
  { id: "dnsMode", category: "network_probe", repairCapability: "manual_network", required: true },
  { id: "dnsReview", category: "network_probe", repairCapability: "manual_network", required: true },
  { id: "dnsConsistency", category: "network_probe", repairCapability: "manual_network", required: true },
  { id: "gatewayProfile", category: "client_gateway", repairCapability: "auto_safe", required: true },
  { id: "deviceLineage", category: "system_info", repairCapability: "non_repairable", required: false },
  { id: "edgeCountry", category: "network_probe", repairCapability: "manual_network", required: false },
  { id: "edgeColo", category: "network_probe", repairCapability: "manual_network", required: false },
  { id: "edgeCity", category: "network_probe", repairCapability: "non_repairable", required: false },
  { id: "edgeAsn", category: "network_probe", repairCapability: "manual_network", required: false },
  { id: "edgeOrg", category: "network_probe", repairCapability: "manual_network", required: false },
  { id: "requestHeaders", category: "client_gateway", repairCapability: "auto_safe", required: false },
  { id: "httpLanguage", category: "client_gateway", repairCapability: "auto_safe", required: true },
  { id: "secFetch", category: "client_gateway", repairCapability: "non_repairable", required: false },
  { id: "clientHints", category: "client_gateway", repairCapability: "non_repairable", required: false },
  { id: "exitType", category: "network_probe", repairCapability: "manual_network", required: false },
  { id: "multiSourceConsistency", category: "network_probe", repairCapability: "manual_network", required: true },
  { id: "ipSourceCount", category: "network_probe", repairCapability: "manual_network", required: false },
  { id: "countrySet", category: "network_probe", repairCapability: "manual_network", required: false },
  { id: "ipCountryRisk", category: "network_probe", repairCapability: "manual_network", required: true },
  { id: "claudeAccessRisk", category: "network_probe", repairCapability: "manual_network", required: true },
  { id: "edgeAsnSecondary", category: "network_probe", repairCapability: "manual_network", required: false },
  { id: "gatewayAsn", category: "network_probe", repairCapability: "manual_network", required: false },
]);

export function canonicalizeTag(tag) {
  if (typeof tag !== "string") return null;
  const cleaned = tag.trim().replace(/_/g, "-");
  if (!cleaned || cleaned === "*") return null;
  try {
    const [canonical] = Intl.getCanonicalLocales(cleaned);
    return canonical ?? null;
  } catch {
    return null;
  }
}

/**
 * 解析 Accept-Language 头：排除 q=0，按 q 降序并保持同权重原有顺序，BCP 47 归一化去重。
 */
export function parseAcceptLanguage(header) {
  if (typeof header !== "string" || !header.trim()) return [];
  const parsed = header
    .split(",")
    .map((part, index) => {
      const [rawTag, ...params] = part.split(";").map((s) => s.trim());
      let q = 1;
      for (const param of params) {
        const match = /^q\s*=\s*([0-9.]+)$/i.exec(param);
        if (match) {
          const val = Number(match[1]);
          if (Number.isFinite(val)) q = val;
        }
      }
      return { tag: canonicalizeTag(rawTag), q, index };
    })
    .filter((entry) => entry.tag && entry.q > 0)
    .sort((a, b) => (b.q !== a.q ? b.q - a.q : a.index - b.index));

  const seen = new Set();
  const result = [];
  for (const entry of parsed) {
    if (!seen.has(entry.tag)) {
      seen.add(entry.tag);
      result.push(entry.tag);
    }
  }
  return result;
}

export function normalizeLanguageList(input) {
  if (Array.isArray(input)) {
    const seen = new Set();
    const out = [];
    for (const item of input) {
      const tag = canonicalizeTag(item);
      if (tag && !seen.has(tag)) {
        seen.add(tag);
        out.push(tag);
      }
    }
    return out;
  }
  if (typeof input === "string") return parseAcceptLanguage(input);
  return [];
}

/**
 * 文字类型完全从规范化语言标签推导（不依赖独立硬编码地区表）。
 */
export function deriveLanguageVariant(tag) {
  const canonical = canonicalizeTag(tag);
  if (!canonical) return "unknown";
  const lower = canonical.toLowerCase();
  if (lower.startsWith("zh-hant") || lower === "zh-tw" || lower === "zh-hk" || lower === "zh-mo") {
    return "zh-Hant";
  }
  if (lower.startsWith("zh-hans") || lower === "zh-cn" || lower === "zh-sg") {
    return "zh-Hans";
  }
  return canonical.split("-")[0].toLowerCase();
}

export function computeConsistencyScore(items) {
  let passed = 0;
  let failed = 0;
  let unverified = 0;
  let notApplicable = 0;
  let requiredApplicable = 0;
  let requiredUnverified = 0;
  let requiredFailed = 0;

  for (const item of items) {
    if (item.status === "not_applicable") {
      notApplicable += 1;
      continue;
    }
    if (item.required) requiredApplicable += 1;
    if (item.status === "pass") {
      passed += 1;
    } else if (item.status === "fail") {
      failed += 1;
      if (item.required) requiredFailed += 1;
    } else {
      unverified += 1;
      if (item.required) requiredUnverified += 1;
    }
  }

  const applicable = passed + failed + unverified;
  if (applicable === 0) {
    return {
      score: null,
      passed,
      applicable,
      unverified,
      failed,
      notApplicable,
      requiredApplicable,
      requiredUnverified,
      requiredFailed,
      canShowFullScore: false,
    };
  }

  const raw = Math.round((passed * 100) / applicable);
  const hasAnyGap = unverified > 0 || failed > 0 || passed < applicable;
  const score = hasAnyGap ? Math.min(99, raw) : 100;

  return {
    score,
    passed,
    applicable,
    unverified,
    failed,
    notApplicable,
    requiredApplicable,
    requiredUnverified,
    requiredFailed,
    canShowFullScore: !hasAnyGap,
  };
}

/**
 * 统一评估入口：输入目标参考、本地观测、模拟自检、外部探测、浏览器/客户端原始信号数组。
 * 输出 49 项完整评估明细与独立「配置一致性」得分。
 */
export function evaluateUnifiedEnvironment({
  target = null,
  localObservation = null,
  simulated = null,
  siteProbe = null,
  dns = null,
  negativeProbe = null,
  browserSignals = [],
  claudeSignals = [],
  managedBrowserState = "unverified",
  nativeDesktopRequest = "unobserved",
  sampledAt = null,
  now = Date.now(),
  ttlMs = 30_000,
  at = sampledAt ?? now,
} = {}) {
  const browserMap = new Map((browserSignals ?? []).map((s) => [s.id, s]));
  const claudeMap = new Map((claudeSignals ?? []).map((s) => [s.id, s]));

  const sampledMs = sampledAt ? Date.parse(String(sampledAt)) : null;
  const isExpired = sampledMs !== null && Number.isFinite(sampledMs) && now - sampledMs > ttlMs;

  const targetTz = target?.timezone ?? null;
  const targetOffset = targetTz ? computeOffsetMinutes(targetTz, at) : null;
  const targetLocale = canonicalizeTag(target?.locale ?? target?.language ?? null);
  const targetLang = canonicalizeTag(target?.language ?? target?.locale ?? null);
  const targetVariant = deriveLanguageVariant(targetLang ?? targetLocale);

  // 本地声明面观测（严禁缺失证据或过期样本判为通过）
  const localTz = isExpired ? null : (localObservation?.timezone ?? null);
  const localOffset = isExpired ? null : (
    typeof localObservation?.getTimezoneOffsetMinutes === "number" && Number.isFinite(localObservation.getTimezoneOffsetMinutes)
      ? (localObservation.getTimezoneOffsetMinutes === 0 ? 0 : localObservation.getTimezoneOffsetMinutes)
      : null
  );
  const localLocale = isExpired ? null : canonicalizeTag(localObservation?.locale ?? null);
  const localLangs = isExpired ? [] : normalizeLanguageList(localObservation?.languages ?? []);
  const localPrimaryLang = localLangs[0] ?? null;
  const localVariant = localPrimaryLang ? deriveLanguageVariant(localPrimaryLang) : "unknown";

  // 外部探测：HTTP 403 / DNS / IPv6 严格区分
  let siteStatus = "pending";
  let siteDetail = "尚未探测 claude.ai 可达性。";
  if (siteProbe) {
    if (siteProbe.status === 403) {
      siteStatus = "denied";
      siteDetail = "已收到响应，本次探测被拒绝（不代表真实客户端成功，也不代表账号异常）。";
    } else if (typeof siteProbe.status === "number" && siteProbe.status >= 200 && siteProbe.status < 400) {
      siteStatus = "ok";
      siteDetail = `HTTP ${siteProbe.status}，网络可达。`;
    } else if (typeof siteProbe.status === "number" && siteProbe.status >= 400) {
      siteStatus = "error";
      siteDetail = `HTTP ${siteProbe.status}，探测受限。`;
    } else {
      siteStatus = "error";
      siteDetail = `网络探测失败：${siteProbe.error ?? "UNKNOWN"}`;
    }
  }

  let dnsStatus = "pending";
  let dnsDetail = "DNS 参考源数据不足，尚未确认。";
  if (dns) {
    if (dns.error) {
      dnsStatus = "error";
      dnsDetail = `DNS 探测异常：${dns.error}`;
    } else if (dns.referenceAgreement === true) {
      dnsStatus = "ok";
      dnsDetail = "双源 DNS 参考交叉核对一致。";
    } else if (dns.referenceAgreement === false) {
      dnsStatus = "mismatch_not_leak";
      dnsDetail = "双源 DNS 参考返回不同集合（CDN 差异不直接判定为泄漏）。";
    } else {
      dnsStatus = "pending";
      dnsDetail = "DNS 参考源未提供足够数据，保持未验证状态。";
    }
  }

  let ipv6Status = "pending";
  let ipv6Detail = "尚未执行 IPv6 直连探测。";
  if (negativeProbe?.ipv6) {
    const err = String(negativeProbe.ipv6.error ?? "");
    const inconclusive = ["ENOTFOUND", "EAI_AGAIN", "ETIMEDOUT", "TIMEOUT", "DNS_TIMEOUT", "ABORT_ERR"].includes(err);
    if (negativeProbe.ipv6.ip) {
      ipv6Status = "exposed";
      ipv6Detail = `检测到公网 IPv6 直连暴露：${negativeProbe.ipv6.ip}`;
    } else if (inconclusive || !err) {
      ipv6Status = "pending";
      ipv6Detail = `公网 IPv6 探测未能确认（${err || "UNVERIFIED"}），不能判定为已阻断。`;
    } else {
      ipv6Status = "blocked";
      ipv6Detail = `公网 IPv6 直连已阻断（${err}）。`;
    }
  }

  // 模拟自检与真实 claudeTrigger 严格分离
  const realTrigger = claudeMap.get("claudeTrigger");
  const hasRealTriggerError = Boolean(realTrigger && realTrigger.assessment === "error" && realTrigger.sampleKind !== "simulation");
  const simulationSelfCheck = simulated
    ? {
        available: true,
        httpStatus: simulated.httpStatus ?? null,
        receivedLanguage: simulated.receivedLanguage ?? null,
        receivedLocale: simulated.receivedLocale ?? null,
        passed: simulated.httpStatus === 200,
      }
    : { available: false, httpStatus: null, receivedLanguage: null, receivedLocale: null, passed: false };

  const items = SIGNAL_CATALOG_49.map((meta) => {
    const b = browserMap.get(meta.id);
    const c = claudeMap.get(meta.id);

    // 1. 本地声明面核心项（按实测对比目标）
    if (meta.id === "timezone" && localObservation) {
      if (!targetTz || !localTz) {
        return { ...meta, status: "unverified", detail: isExpired ? "采样已过期，时区未验证。" : "缺少实测时区或目标时区，保持未验证。", evidenceSource: "local", isStale: isExpired };
      }
      const match = localTz === targetTz;
      return { ...meta, status: match ? "pass" : "fail", detail: match ? `本地时区 ${localTz} 与目标一致。` : `本地时区 ${localTz} 与目标 ${targetTz} 不一致（偏移相同不等于时区名相同）。`, evidenceSource: "local", isStale: false };
    }
    if (meta.id === "timezoneOffset" && localObservation) {
      if (targetOffset === null || localOffset === null) {
        return { ...meta, status: "unverified", detail: isExpired ? "采样已过期，时区偏移未验证。" : "缺少实测时区偏移或目标偏移，保持未验证。", evidenceSource: "local", isStale: isExpired };
      }
      const match = localOffset === targetOffset;
      return { ...meta, status: match ? "pass" : "fail", detail: match ? `时区偏移 (${localOffset}) 与目标一致。` : `时区偏移 (${localOffset}) 与目标 (${targetOffset}) 不一致。`, evidenceSource: "local", isStale: false };
    }
    if (meta.id === "locale" && localObservation) {
      if (!targetLocale || !localLocale) {
        return { ...meta, status: "unverified", detail: isExpired ? "采样已过期，区域设置未验证。" : "缺少实测 locale 或目标区域，保持未验证。", evidenceSource: "local", isStale: isExpired };
      }
      const match = localLocale === targetLocale;
      return { ...meta, status: match ? "pass" : "fail", detail: match ? `本地区域 ${localLocale} 与目标一致。` : `本地区域 ${localLocale} 与目标 ${targetLocale} 不一致。`, evidenceSource: "local", isStale: false };
    }
    if (meta.id === "language" && localObservation) {
      if (!targetLang || !localPrimaryLang) {
        return { ...meta, status: "unverified", detail: isExpired ? "采样已过期，语言未验证。" : "缺少实测语言或目标语言，保持未验证。", evidenceSource: "local", isStale: isExpired };
      }
      const match = localPrimaryLang === targetLang;
      return { ...meta, status: match ? "pass" : "fail", detail: match ? `主语言 ${localPrimaryLang} 与目标一致。` : `主语言 ${localPrimaryLang} 与目标 ${targetLang} 不一致。`, evidenceSource: "local", isStale: false };
    }
    if (meta.id === "languageVariant" && localObservation) {
      if (!targetLang || !localPrimaryLang) {
        return { ...meta, status: "unverified", detail: isExpired ? "采样已过期，文字类型未验证。" : "缺少实测语言，无法推导文字类型。", evidenceSource: "local", isStale: isExpired };
      }
      const match = localVariant === targetVariant;
      return { ...meta, status: match ? "pass" : "fail", detail: match ? `文字类型 ${localVariant} 由语言 ${localPrimaryLang} 推导且与目标一致。` : `文字类型 ${localVariant} 与目标 ${targetVariant} 不一致。`, evidenceSource: "local", isStale: false };
    }

    // 2. 系统固有信息项（明确不可自动修复，如 emojiStyle）
    if (meta.id === "emojiStyle") {
      return { ...meta, status: "not_applicable", detail: "系统固有渲染特征（非声明面配置项，不纳入自动修复）。", evidenceSource: "system", isStale: false };
    }

    // 3. 真实 claudeTrigger 保护（绝不被模拟 200 覆盖）
    if (meta.id === "claudeTrigger") {
      if (hasRealTriggerError) {
        return { ...meta, status: "fail", detail: `保留真实上游错误：${realTrigger.value || realTrigger.detail || "error"}`, evidenceSource: "real_client", isStale: false };
      }
      if (nativeDesktopRequest === "unobserved" && (!realTrigger || realTrigger.sampleKind === "simulation")) {
        return { ...meta, status: "unverified", detail: "尚未观测到真实桌面客户端请求（模拟自检单独列示）。", evidenceSource: "none", isStale: false };
      }
    }

    // 4. 外部探测项（403 / DNS）
    if (meta.id === "claudeReachability" && siteProbe) {
      return { ...meta, status: siteStatus === "ok" ? "pass" : siteStatus === "denied" ? "fail" : "unverified", detail: siteDetail, evidenceSource: "probe", isStale: false };
    }
    if (meta.id === "dnsConsistency" && dns) {
      return { ...meta, status: dnsStatus === "ok" ? "pass" : dnsStatus === "error" ? "fail" : "unverified", detail: dnsDetail, evidenceSource: "dns", isStale: false };
    }

    // 5. 其余项根据 browser / claude 观测合并评估
    const sample = c && c.assessment !== "not_applicable" ? c : b;
    if (!sample) {
      return { ...meta, status: "unverified", detail: "尚无实测证据。", evidenceSource: "none", isStale: isExpired };
    }
    if (sample.assessment === "not_applicable") {
      return { ...meta, status: "not_applicable", detail: sample.detail || "当前环境不适用。", evidenceSource: sample.source || "unknown", isStale: false };
    }
    if (isExpired || sample.assessment === "unknown") {
      return { ...meta, status: "unverified", detail: isExpired ? "样本已过期，需重新检测。" : (sample.detail || "证据不足，未判定。"), evidenceSource: sample.source || "unknown", isStale: isExpired };
    }
    if (sample.assessment === "ok") {
      return { ...meta, status: "pass", detail: sample.detail || "已通过。", evidenceSource: sample.source || "unknown", isStale: false };
    }
    return { ...meta, status: "fail", detail: sample.detail || "未通过。", evidenceSource: sample.source || "unknown", isStale: false };
  });

  const localDeclarativeIds = new Set(["timezone", "timezoneOffset", "locale", "language", "languageVariant"]);
  const localDeclarativeItems = items.filter((item) => localDeclarativeIds.has(item.id));
  const requiresLocalModification = localDeclarativeItems.some((item) => item.status === "fail");

  const consistencyScore = computeConsistencyScore(items);

  return {
    catalogCount: items.length,
    items,
    consistencyScore,
    requiresLocalModification,
    managedBrowserState,
    nativeDesktopRequest,
    simulationSelfCheck,
    realTriggerPreserved: hasRealTriggerError,
    externalProbes: {
      site: siteStatus,
      siteDetail,
      dns: dnsStatus,
      dnsDetail,
      ipv6: ipv6Status,
      ipv6Detail,
    },
  };
}
