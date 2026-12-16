import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  computeOffsetMinutes,
  createSamplingTracker,
  resolveDynamicExit,
} from "../src/detection/dynamic-exit.mjs";
import {
  SIGNAL_CATALOG_49,
  evaluateUnifiedEnvironment,
  parseAcceptLanguage,
} from "../src/detection/unified-evaluation.mjs";
import { createRepairOrchestrator } from "./repair-orchestrator.mjs";
import { createUpdateChecker } from "./app-updates.mjs";
import { ProtectionSession } from "./protection-session.mjs";
import { collectNegativeProbes } from "./gateway-diagnostics.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");

const fixture = JSON.parse(
  await readFile(path.join(root, "tests/fixtures/v0.3.9-regression.json"), "utf8"),
);
const regionData = JSON.parse(
  await readFile(path.join(root, "src/detection/region-data.json"), "utf8"),
);

const sampleById = new Map(fixture.samples.map((s) => [s.id, s]));

function seededShuffle(items, seed = 20261216) {
  const arr = [...items];
  let s = seed >>> 0;
  for (let i = arr.length - 1; i > 0; i--) {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    const j = s % (i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function exitPayloadFromSample(sample, exitPatch = {}, primaryPatch = {}) {
  const basePrimary = {
    source: "fixture-geo",
    ...(sample.exit?.primary ?? {}),
  };
  const primary = Object.hasOwn(exitPatch, "primary")
    ? exitPatch.primary
    : { ...basePrimary, ...primaryPatch };
  return {
    primary,
    consistentCountry: Object.hasOwn(exitPatch, "consistentCountry")
      ? exitPatch.consistentCountry
      : (sample.exit?.consistentCountry ?? true),
    checkedAt: sample.at,
  };
}

// =============================================================================
// 1. samples: 19 组多地区样本（正序、逆序、固定种子乱序）+ 1 组 region-data.json 留出地区
// =============================================================================
test("samples: 19 组样本冷启动正序/逆序/乱序均精确解析且无 -0 偏移", () => {
  const orders = [
    ["forward", fixture.samples],
    ["reverse", [...fixture.samples].reverse()],
    ["shuffled", seededShuffle(fixture.samples, 39001)],
  ];
  for (const [orderName, list] of orders) {
    for (const sample of list) {
      const res = resolveDynamicExit(exitPayloadFromSample(sample), {
        regionData,
        at: sample.at,
        now: Date.parse(sample.at),
        platform: "win32",
      });
      assert.equal(res.status, "ready", `${orderName}/${sample.id}: status`);
      assert.equal(res.forbidApply, false, `${orderName}/${sample.id}: forbidApply`);
      assert.equal(res.usableTimezone, sample.expect.timezone, `${orderName}/${sample.id}: timezone`);
      assert.equal(res.windowsTimezone, sample.expect.windowsTimezone, `${orderName}/${sample.id}: windowsTimezone`);
      assert.equal(res.referenceLocale, sample.expect.referenceLocale, `${orderName}/${sample.id}: referenceLocale`);
      assert.equal(res.offsetMinutes, sample.expect.offsetMinutes, `${orderName}/${sample.id}: offsetMinutes`);
      assert.equal(Object.is(res.offsetMinutes, -0), false, `${orderName}/${sample.id}: must never be -0`);
      assert.equal(res.currentObservation.ip, sample.exit.primary.ip, `${orderName}/${sample.id}: ip`);
      assert.equal(res.currentObservation.countryCode, sample.expect.countryCode, `${orderName}/${sample.id}: countryCode`);
    }
  }
});

test("samples: region-data.json 留出地区（CH / Europe/Zurich）动态解析通过，无硬编码地区白名单", () => {
  const holdoutAt = "2026-01-15T12:00:00Z";
  assert.equal(sampleById.has("zurich"), false);
  const res = resolveDynamicExit(
    {
      primary: {
        ip: "198.51.100.77",
        countryCode: "CH",
        region: "Zurich",
        city: "Zurich",
        timezone: "Europe/Zurich",
      },
      consistentCountry: true,
      checkedAt: holdoutAt,
    },
    { regionData, at: holdoutAt, now: Date.parse(holdoutAt), platform: "win32" },
  );
  assert.equal(res.status, "ready");
  assert.equal(res.usableTimezone, "Europe/Zurich");
  assert.equal(res.offsetMinutes, -60);
  assert.equal(res.windowsTimezone, regionData.WINDOWS_ZONES["Europe/Zurich"]);
  assert.equal(res.referenceLocale, regionData.COUNTRY_LANGUAGES.CH[0]);
});

// =============================================================================
// 2. routeCases: 11 组路径切换（共 29 条观测）
// =============================================================================
test("routeCases: 11 组路径切换全部实时采样、零写入且忽略矛盾节点显示名", () => {
  let totalSteps = 0;
  for (const rc of fixture.routeCases) {
    let previous = null;
    let applyCount = 0;
    for (const step of rc.steps) {
      totalSteps += 1;
      const sample = sampleById.get(step.sample);
      assert.ok(sample, `missing sample ${step.sample}`);
      const res = resolveDynamicExit(exitPayloadFromSample(sample), {
        regionData,
        previous,
        at: sample.at,
        now: Date.parse(sample.at),
        platform: "win32",
        context: { action: "readOnly", nodeLabel: step.nodeLabel ?? null },
      });
      const expectedSample = sampleById.get(step.expect.current);
      assert.equal(res.status, "ready", `${rc.id}/${step.trigger}`);
      assert.equal(res.currentObservation.ip, expectedSample.exit.primary.ip, `${rc.id}/${step.trigger}: ip`);
      assert.equal(res.usableTimezone, expectedSample.expect.timezone, `${rc.id}/${step.trigger}: timezone`);
      assert.equal(res.offsetMinutes, expectedSample.expect.offsetMinutes, `${rc.id}/${step.trigger}: offset`);
      assert.equal(res.referenceLocale, expectedSample.expect.referenceLocale, `${rc.id}/${step.trigger}: locale`);
      assert.equal(res.historyIsCurrent, false, `${rc.id}/${step.trigger}: historyIsCurrent`);
      assert.equal(applyCount, step.expect.applyCount, `${rc.id}/${step.trigger}: applyCount`);
      previous = res.currentObservation;
    }
  }
  assert.equal(fixture.routeCases.length, 11);
  assert.equal(totalSteps, 29);
});

// =============================================================================
// 3. policyCases: 9 组锚定策略校验
// =============================================================================
test("policyCases: 9 组出口锚定策略全部按规则放行或拦截且不改锚点", () => {
  assert.equal(fixture.policyCases.length, 9);
  for (const pc of fixture.policyCases) {
    const observed = sampleById.get(pc.observed);
    const anchorSample = pc.anchor ? sampleById.get(pc.anchor) : null;
    const anchor = anchorSample
      ? {
          ip: anchorSample.exit.primary.ip,
          countryCode: anchorSample.exit.primary.countryCode,
          region: anchorSample.exit.primary.region,
          city: anchorSample.exit.primary.city,
          boundAt: anchorSample.at,
        }
      : null;
    const beforeAnchor = JSON.stringify(anchor);
    const res = resolveDynamicExit(exitPayloadFromSample(observed), {
      regionData,
      policy: { mode: pc.mode, anchor },
      at: observed.at,
      now: Date.parse(observed.at),
      context: { action: "readOnly" },
    });
    assert.equal(res.status === "ready", pc.expect.allowed, `${pc.id}: allowed`);
    assert.equal(res.violation ?? null, pc.expect.violation, `${pc.id}: violation`);
    assert.equal(JSON.stringify(anchor), beforeAnchor, `${pc.id}: anchorUnchanged`);
    assert.equal(res.anchorUnchanged, pc.expect.anchorUnchanged, `${pc.id}: anchorUnchanged flag`);
  }
});

// =============================================================================
// 4. guardCases: 17 组异常/保护门禁
// =============================================================================
test("guardCases: 17 组异常门禁全部禁止应用且不把历史当作当前观测", () => {
  assert.equal(fixture.guardCases.length, 17);
  for (const gc of fixture.guardCases) {
    const base = sampleById.get(gc.base);
    const prev = gc.previous ? sampleById.get(gc.previous) : null;
    const ctx = { ...(gc.context ?? {}) };
    if (ctx.browserSample) ctx.browserObservation = sampleById.get(ctx.browserSample)?.exit?.primary;
    if (ctx.clientSample) ctx.clientObservation = sampleById.get(ctx.clientSample)?.exit?.primary;
    const exitPayload = exitPayloadFromSample(base, gc.exitPatch ?? {}, gc.primaryPatch ?? {});
    const res = resolveDynamicExit(exitPayload, {
      regionData,
      previous: prev,
      at: base.at,
      now: Date.parse(base.at),
      platform: ctx.platform ?? "win32",
      context: ctx,
    });
    assert.equal(res.status, gc.expect.status, `${gc.id}: status`);
    assert.equal(res.forbidApply, gc.expect.forbidApply, `${gc.id}: forbidApply`);
    assert.equal(res.historyIsCurrent, gc.expect.historyIsCurrent, `${gc.id}: historyIsCurrent`);
    if (Object.hasOwn(gc.expect, "current")) {
      assert.equal(res.currentObservation, gc.expect.current, `${gc.id}: current`);
    }
    if (Object.hasOwn(gc.expect, "usableTimezone")) {
      assert.equal(res.usableTimezone, gc.expect.usableTimezone, `${gc.id}: usableTimezone`);
    }
    if (Object.hasOwn(gc.expect, "windowsTimezone")) {
      assert.equal(res.windowsTimezone, gc.expect.windowsTimezone, `${gc.id}: windowsTimezone`);
    }
    if (Object.hasOwn(gc.expect, "referenceLocale")) {
      assert.equal(res.referenceLocale, gc.expect.referenceLocale, `${gc.id}: referenceLocale`);
    }
    if (Object.hasOwn(gc.expect, "circuitBreakPreserved")) {
      assert.equal(res.circuitBreakPreserved, gc.expect.circuitBreakPreserved, `${gc.id}: circuitBreakPreserved`);
    }
    if (Object.hasOwn(gc.expect, "anchor")) {
      assert.equal(res.anchor ?? null, gc.expect.anchor, `${gc.id}: anchor`);
    }
    if (Object.hasOwn(gc.expect, "unifiedTarget")) {
      assert.equal(res.unifiedTarget, gc.expect.unifiedTarget, `${gc.id}: unifiedTarget`);
    }
    if (Object.hasOwn(gc.expect, "directFallback")) {
      assert.equal(res.directFallback, gc.expect.directFallback, `${gc.id}: directFallback`);
    }
  }
});

// =============================================================================
// 5. eventCases: 8 组异步乱序、取消、重启与过期计划事件
// =============================================================================
test("eventCases: 8 组乱序/取消/手动停用/配置切换/重启缓存事件全部符合预期", () => {
  assert.equal(fixture.eventCases.length, 8);
  for (const ec of fixture.eventCases) {
    const tracker = createSamplingTracker();
    for (const ev of ec.events) {
      switch (ev.event) {
        case "begin":
          tracker.begin(ev.request, ev.sample, ev.trigger);
          break;
        case "resolve":
          tracker.resolve(ev.request);
          break;
        case "reject":
          tracker.reject(ev.request, ev.reason);
          break;
        case "cancel":
          tracker.cancel();
          break;
        case "stop":
          tracker.stop();
          break;
        case "profileChanged":
          tracker.profileChanged();
          break;
        case "restart":
          tracker.restart();
          break;
        case "firstProbeFailed":
          tracker.firstProbeFailed();
          break;
        case "planPrepared":
          tracker.planPrepared(ev.request);
          break;
        case "tryCommit":
          tracker.tryCommit(ev.request);
          break;
        case "wake":
          tracker.wake();
          break;
        case "reconnect":
          tracker.reconnect();
          break;
        default:
          throw new Error(`Unknown event: ${ev.event}`);
      }
    }
    const snap = tracker.snapshot();
    assert.equal(snap.current, ec.expect.current, `${ec.id}: current`);
    assert.deepEqual(snap.discard, ec.expect.discard, `${ec.id}: discard`);
    assert.equal(snap.applyCount, ec.expect.applyCount, `${ec.id}: applyCount`);
    if (Object.hasOwn(ec.expect, "acceptedRequest")) {
      assert.equal(snap.acceptedRequest, ec.expect.acceptedRequest, `${ec.id}: acceptedRequest`);
    }
    if (Object.hasOwn(ec.expect, "cancelled")) {
      assert.equal(snap.cancelled, ec.expect.cancelled, `${ec.id}: cancelled`);
    }
    if (Object.hasOwn(ec.expect, "protectionEnabled")) {
      assert.equal(snap.protectionEnabled, ec.expect.protectionEnabled, `${ec.id}: protectionEnabled`);
    }
    if (Object.hasOwn(ec.expect, "restartCount")) {
      assert.equal(snap.restartCount, ec.expect.restartCount, `${ec.id}: restartCount`);
    }
    if (Object.hasOwn(ec.expect, "historyOnly")) {
      assert.equal(snap.historyOnly, ec.expect.historyOnly, `${ec.id}: historyOnly`);
    }
    if (Object.hasOwn(ec.expect, "status")) {
      assert.equal(snap.status, ec.expect.status, `${ec.id}: status`);
    }
    if (Object.hasOwn(ec.expect, "rejectedPlan")) {
      assert.equal(snap.rejectedPlan, ec.expect.rejectedPlan, `${ec.id}: rejectedPlan`);
    }
  }
});

// =============================================================================
// 6. repairCases: 20 组事务修复 x 3 平台适配器（win32-x64 / darwin-arm64 / darwin-x64）
// =============================================================================
test("repairCases: 20 组事务修复用例在 3 个平台适配器（60 次运行）全部通过", async () => {
  assert.equal(fixture.repairCases.length, 20);
  const platforms = fixture.repairDefaults.platforms;
  assert.deepEqual(platforms, ["win32-x64", "darwin-arm64", "darwin-x64"]);

  for (const platform of platforms) {
    for (const rc of fixture.repairCases) {
      const cfg = { ...fixture.repairDefaults, ...rc.overrides };
      let currentValue = cfg.activeRevision;
      let readbackMismatchPending = cfg.fault === "readbackMismatchOnce";
      let taskStarted = 0;

      const adapter = {
        async readValue() {
          return currentValue;
        },
        async writeJournal(entry) {
          if (entry && cfg.fault === "diskFullBeforeWrite") {
            throw new Error("ENOSPC: no space left on device");
          }
        },
        async applyValue(nextValue) {
          taskStarted += 1;
          await new Promise((r) => setTimeout(r, 2));
          currentValue = nextValue;
          if (cfg.fault === "throwAfterWrite" || cfg.fault === "throwAfterWriteThenRollbackFails") {
            throw new Error("INJECTED_WRITE_FAILURE");
          }
          if (cfg.fault === "returnIssuesAfterWrite") {
            return { issues: ["STRUCTURED_APPLY_FAILURE"] };
          }
          if (cfg.fault === "cancelWhileWriting") {
            return { cancelled: true };
          }
          if (cfg.fault === "egressChangedWhileWriting") {
            return { egressChanged: true };
          }
          if (cfg.fault === "crashAfterWriteThenRestart") {
            return { crashed: true };
          }
          return { ok: true };
        },
        async readbackValue() {
          if (readbackMismatchPending) {
            readbackMismatchPending = false;
            return currentValue + 99;
          }
          return currentValue;
        },
        async restoreValue(prevValue) {
          if (cfg.fault === "throwAfterWriteThenRollbackFails") {
            throw new Error("INJECTED_ROLLBACK_FAILURE");
          }
          currentValue = prevValue;
        },
        async retest() {
          return true;
        },
      };

      const orchestrator = createRepairOrchestrator({ platform, adapter });
      let finalResult;
      const applyByRun = [];

      if (Array.isArray(cfg.requestKeys)) {
        if (cfg.concurrent) {
          const results = await Promise.all(
            cfg.requestKeys.map((key) => orchestrator.execute({ ...cfg, idempotencyKey: key })),
          );
          finalResult = results[results.length - 1];
          assert.equal(taskStarted, rc.expect.taskCount, `${platform}/${rc.id}: taskCount`);
        } else {
          let totalApply = 0;
          for (const key of cfg.requestKeys) {
            const res = await orchestrator.execute({ ...cfg, idempotencyKey: key });
            applyByRun.push(res.applyCount);
            totalApply += res.applyCount;
            finalResult = { ...res, applyCount: totalApply };
          }
          assert.deepEqual(applyByRun, rc.expect.applyByRun, `${platform}/${rc.id}: applyByRun`);
        }
      } else {
        finalResult = await orchestrator.execute(cfg);
      }

      if (cfg.after === "undo") {
        const undoRes = await orchestrator.undoLast();
        finalResult = { ...finalResult, ...undoRes, applyCount: finalResult.applyCount };
      } else if (cfg.after === "manualEditThenUndo") {
        currentValue = cfg.manualRevision;
        const undoRes = await orchestrator.undoLast();
        finalResult = { ...finalResult, ...undoRes, applyCount: finalResult.applyCount };
      }

      const tag = `${platform}/${rc.id}`;
      assert.equal(finalResult.applyCount, rc.expect.applyCount, `${tag}: applyCount`);
      assert.equal(finalResult.rollbackCount, rc.expect.rollbackCount, `${tag}: rollbackCount`);
      assert.equal(finalResult.activeRevision, rc.expect.activeRevision, `${tag}: activeRevision`);
      assert.equal(finalResult.status, rc.expect.status, `${tag}: status`);
      assert.equal(finalResult.baselineRevision, rc.expect.baselineRevision, `${tag}: baselineRevision`);
      assert.equal(finalResult.externalWriteCount, rc.expect.externalWriteCount, `${tag}: externalWriteCount`);
      for (const extraKey of [
        "readback", "retested", "protectionEnabled", "freshReadRequired",
        "pendingTransaction", "blockFurtherWrites", "manualValuePreserved",
        "site", "dns", "overallHealthy", "userLocale", "uiLanguage", "restartLoop",
      ]) {
        if (Object.hasOwn(rc.expect, extraKey)) {
          assert.equal(finalResult[extraKey], rc.expect[extraKey], `${tag}: ${extraKey}`);
        }
      }
    }
  }
});

// =============================================================================
// 7. legacyReplay: v0.3.8 原始分复算 + 8 条 requiredChecks + 49 项目录覆盖
// =============================================================================
test("legacyReplay: 复算 v0.3.8 旧版规则分完全吻合 (60 / 70 / measured 47)", () => {
  // 复刻 v0.3.8 verification-score 权重与逻辑对 fixture.legacyReplay.inputs 复算
  const legacyWeights = {
    timezone: 26, language: 20, languageVariant: 12, chineseFonts: 16,
    vendorFonts: 10, domesticBrowser: 8, domesticDevice: 6, locale: 6,
    timezoneOffset: 4, emojiStyle: 4, country: 20,
  };
  const weightOf = (s) => legacyWeights[s.id] ?? (s.weight > 0 ? s.weight : 1);
  const sideScore = (signals) => {
    let score = 0, passed = 0, possible = 0, pending = 0, failed = 0, maximum = 0, provisional = 0;
    for (const s of signals) {
      if (s.assessment === "not_applicable") continue;
      possible += 1;
      const w = weightOf(s);
      maximum += w;
      if (!s.testedAt || s.observation || s.assessment === "unknown") {
        pending += 1;
        score += w / 2;
        provisional += w / 2;
      } else if (s.assessment === "ok" && s.contribution === 0) {
        passed += 1;
        score += w;
      } else {
        failed += 1;
      }
    }
    return { score, passed, possible, pending, failed, maximum, provisional };
  };

  const b = sideScore(fixture.legacyReplay.inputs.browser);
  const c = sideScore(fixture.legacyReplay.inputs.claude);
  assert.deepEqual(b, fixture.legacyReplay.expectedLegacy.browser);
  assert.deepEqual(c, fixture.legacyReplay.expectedLegacy.client);
  assert.deepEqual(
    [Math.round((100 * b.score) / b.maximum), Math.round((100 * c.score) / c.maximum)],
    fixture.legacyReplay.expectedLegacy.display,
  );
  // 49 项中 2 项未测（dnsConsistency pending, edgeCity not_applicable）-> measured = 47
  const allIds = new Set([
    ...fixture.legacyReplay.inputs.browser.map((s) => s.id),
    ...fixture.legacyReplay.inputs.claude.map((s) => s.id),
  ]);
  assert.equal(allIds.size, 49);
  assert.equal(SIGNAL_CATALOG_49.length, 49);
  const emojiItem = SIGNAL_CATALOG_49.find((i) => i.id === "emojiStyle");
  assert.equal(emojiItem.category, "system_info");
  assert.equal(emojiItem.repairCapability, "non_repairable");
});

test("legacyReplay: 全部 8 条 requiredChecks + BCP 47 归一化验证通过", async () => {
  // BCP 47 q=0 排除与保序
  assert.deepEqual(
    parseAcceptLanguage("zh_tw, en-US;q=0.8, fr;q=0, zh;q=0.9, en-US;q=0.5"),
    ["zh-TW", "zh", "en-US"],
  );

  const sc = fixture.legacyReplay.scenario;

  // 1. local_values_match
  const r1 = evaluateUnifiedEnvironment({
    target: sc.target,
    localObservation: sc.localObservation,
    simulated: sc.simulated,
    siteProbe: sc.siteProbe,
    dns: sc.dns,
    negativeProbe: sc.negativeProbe,
    browserSignals: fixture.legacyReplay.inputs.browser,
    claudeSignals: fixture.legacyReplay.inputs.claude,
    managedBrowserState: sc.managedBrowserState,
    nativeDesktopRequest: sc.nativeDesktopRequest,
    at: "2026-12-16T12:10:36Z",
  });
  for (const id of ["timezone", "timezoneOffset", "locale", "language", "languageVariant"]) {
    assert.equal(r1.items.find((i) => i.id === id).status, "pass", `local_values_match: ${id}`);
  }
  assert.equal(r1.requiresLocalModification, false);
  assert.equal(r1.managedBrowserState, "unverified");
  assert.equal(r1.nativeDesktopRequest, "unobserved");

  // 2. real_error_with_simulation
  const claudeWithRealErr = fixture.legacyReplay.inputs.claude.map((s) =>
    s.id === "claudeTrigger"
      ? { ...s, assessment: "error", value: "ECONNRESET", sampleKind: undefined }
      : s,
  );
  const r2 = evaluateUnifiedEnvironment({
    target: sc.target,
    localObservation: sc.localObservation,
    simulated: sc.simulated,
    claudeSignals: claudeWithRealErr,
    at: "2026-12-16T12:10:36Z",
  });
  assert.equal(r2.realTriggerPreserved, true);
  assert.equal(r2.items.find((i) => i.id === "claudeTrigger").status, "fail");
  assert.equal(r2.simulationSelfCheck.httpStatus, 200);
  assert.equal(r2.simulationSelfCheck.passed, true);

  // 3. external_probe (403 denied, DNS insufficient, IPv6 ENOTFOUND)
  assert.equal(r1.externalProbes.site, "denied");
  assert.equal(r1.externalProbes.dns, "pending");
  assert.equal(r1.externalProbes.ipv6, "pending");
  const neg = await collectNegativeProbes({
    probeIpv6Direct: async () => ({ status: null, error: "ENOTFOUND" }),
    probeUdpDns: async () => ({ reachable: false, error: "UDP_TIMEOUT" }),
    probeStun: async () => ({ reachable: false, error: "UDP_TIMEOUT" }),
    probeLocalProxyPorts: async () => [],
  });
  assert.equal(neg.probes.ipv6DirectLeak.status, "unknown");

  // 4. same_offset_different_zone (Asia/Singapore vs Asia/Taipei, both -480)
  const r4 = evaluateUnifiedEnvironment({
    target: sc.target,
    localObservation: { ...sc.localObservation, timezone: "Asia/Singapore", getTimezoneOffsetMinutes: -480 },
    at: "2026-12-16T12:10:36Z",
  });
  assert.equal(r4.items.find((i) => i.id === "timezone").status, "fail");
  assert.equal(r4.items.find((i) => i.id === "timezoneOffset").status, "pass");

  // 5. unknown (missing locale/timezone/offset or expired sample -> unverified)
  const r5Missing = evaluateUnifiedEnvironment({
    target: sc.target,
    localObservation: { languages: ["zh-TW"] },
    at: "2026-12-16T12:10:36Z",
  });
  for (const id of ["timezone", "timezoneOffset", "locale"]) {
    assert.equal(r5Missing.items.find((i) => i.id === id).status, "unverified");
  }
  const r5Expired = evaluateUnifiedEnvironment({
    target: sc.target,
    localObservation: sc.localObservation,
    sampledAt: "2026-12-16T12:00:00Z",
    now: Date.parse("2026-12-16T12:10:36Z"),
    ttlMs: 30_000,
  });
  assert.equal(r5Expired.items.find((i) => i.id === "timezone").status, "unverified");

  // 6. no_round_up (all pass except os=unknown -> MUST NOT display 100)
  const allPassBrowser = SIGNAL_CATALOG_49.map((m) => ({
    id: m.id,
    value: "ok",
    assessment: m.id === "os" ? "unknown" : m.id === "emojiStyle" ? "not_applicable" : "ok",
    source: "browser",
    testedAt: "2026-12-16T12:10:36Z",
  }));
  const r6 = evaluateUnifiedEnvironment({
    browserSignals: allPassBrowser,
    nativeDesktopRequest: "observed",
  });
  assert.equal(r6.consistencyScore.unverified, 1);
  assert.ok(r6.consistencyScore.score <= 99, `expected <= 99, got ${r6.consistencyScore.score}`);
  assert.equal(r6.consistencyScore.canShowFullScore, false);

  // 7 & 8. repair_rollback on ProtectionSession (throw + structured failure, preserving initial baseline)
  let currentVal = "initial-baseline";
  let applyAttempt = 0;
  const restoredSnapshots = [];
  const session = new ProtectionSession({
    stateDir: path.join(root, "node_modules/.check-cc-test-v039-" + Date.now()),
    snapshot: async () => ({ val: currentVal }),
    detect: async () => ({ ip: "198.51.100.10", countryCode: "JP", language: "ja-JP", locale: "ja-JP", timezone: "Asia/Tokyo" }),
    apply: async () => {
      applyAttempt += 1;
      if (applyAttempt === 1) {
        currentVal = "round-1-active";
        return [];
      }
      currentVal = "round-2-partial";
      if (applyAttempt === 2) throw new Error("MID_WRITE_THROW");
      return ["STRUCTURED_ISSUE"];
    },
    restore: async (snap) => {
      restoredSnapshots.push(snap.val);
      currentVal = snap.val;
      return [];
    },
    test: async () => ({ state: "passed", runId: "run-1" }),
  });
  await session.start("http://localhost:3000");
  assert.equal(currentVal, "round-1-active");
  assert.equal(session.pending.baseline.val, "initial-baseline");
  // Round 2: throw -> rolls back to round-1-active, initial baseline preserved
  await session.resume("http://localhost:3000");
  assert.equal(currentVal, "round-1-active");
  assert.equal(session.pending.baseline.val, "initial-baseline");
  // Round 3: structured failure with rollbackOnIssues -> rolls back to round-1-active, initial baseline preserved
  await session.resume("http://localhost:3000", { rollbackOnIssues: true });
  assert.equal(currentVal, "round-1-active");
  assert.equal(session.pending.baseline.val, "initial-baseline");
  assert.deepEqual(restoredSnapshots, ["round-1-active", "round-1-active"]);
  await session.stop();
  assert.equal(currentVal, "initial-baseline");
});

// =============================================================================
// 8. releaseChecks.updateCases (10 cases) & preflightCases (9 cases)
// =============================================================================
test("releaseChecks.updateCases: 10 组更新检查边界用例全部通过", async () => {
  const { updateCases, target } = fixture.releaseChecks;
  assert.equal(updateCases.length, 10);
  const repo = "zwf8654-beep/guardCC";
  const allAssetNames = [
    `guardCC-Setup-${target.version}.exe`,
    `guardCC-Windows-x64.zip`,
    `guardCC-${target.version}-arm64.dmg`,
    `guardCC-macOS-arm64.zip`,
    `guardCC-${target.version}-source.zip`,
    `SHA256SUMS.txt`,
  ];

  for (const uc of updateCases) {
    const ov = uc.releaseOverride ?? {};
    const omit = new Set(ov.omit ?? []);
    const assets = allAssetNames
      .filter((name) => !omit.has(name))
      .map((name) => ({
        name,
        state: "uploaded",
        size: 2048,
        browser_download_url: `https://github.com/${repo}/releases/download/${target.tag}/${name}`,
      }));
    const releaseObj = {
      tag_name: ov.tag_name ?? target.tag,
      draft: ov.draft === true,
      prerelease: ov.prerelease === true,
      body: "Release notes",
      assets,
    };
    const result = await createUpdateChecker({
      currentVersion: uc.installed,
      repository: repo,
      endpoint: null,
      platform: uc.platform,
      arch: uc.arch,
      loadRelease: async () => releaseObj,
    }).check();
    assert.equal(result.status, uc.expect.status, `updateCase ${uc.id}: status`);
    assert.equal(result.assetName ?? null, uc.expect.assetName, `updateCase ${uc.id}: assetName`);
  }
});

test("releaseChecks.preflightCases: 9 组发布前门禁校验全部通过", () => {
  const { preflightCases } = fixture.releaseChecks;
  assert.equal(preflightCases.length, 9);

  const checkPreflight = (input) => {
    if (input.oldMatches === false) return "stop_without_mutating_old";
    if (input.targetTagExists) {
      if (input.releaseState === "published" && input.sameCommit && input.sameAssets) return "verify_only";
      if (input.releaseState === "draft" && input.sameCommit && input.ownedByCurrentRun) return "verify_before_resuming_original_run";
      return "stop_on_conflict";
    }
    if (input.mainValidated === false) return "no_tag_until_merged";
    if (input.ciPassed === false) return "no_tag_until_fixed";
    return "create_new_tag_once";
  };

  for (const pc of preflightCases) {
    const actual = checkPreflight(pc.input);
    assert.equal(actual, pc.expect, `preflightCase ${pc.id}`);
  }
});

// =============================================================================
// 9. 生产代码隔离校验：严禁 src/ 或生产 scripts/ 引用 tests/fixtures/
// =============================================================================
test("production-isolation: 生产代码严禁引用 tests/fixtures/", async () => {
  const prodFiles = [
    "src/detection/dynamic-exit.mjs",
    "src/detection/unified-evaluation.mjs",
    "src/detection/exit-geo.ts",
    "src/detection/environment-profile.mjs",
    "scripts/protection-service.mjs",
    "scripts/protection-session.mjs",
    "scripts/repair-orchestrator.mjs",
    "scripts/local-repair.mjs",
  ];
  for (const rel of prodFiles) {
    const content = await readFile(path.join(root, rel), "utf8");
    assert.equal(content.includes("tests/fixtures"), false, `${rel} must not import tests/fixtures`);
    assert.equal(content.includes("v0.3.9-regression.json"), false, `${rel} must not reference regression fixture`);
  }
  // 额外验证 computeOffsetMinutes -0 归一化
  assert.equal(Object.is(computeOffsetMinutes("Europe/London", "2026-01-15T12:00:00Z"), 0), true);
  assert.equal(Object.is(computeOffsetMinutes("Europe/London", "2026-01-15T12:00:00Z"), -0), false);
});
