export type UnifiedItemStatus = "pass" | "fail" | "unverified" | "not_applicable";
export type UnifiedRepairCapability = "auto_safe" | "confirm_system" | "manual_network" | "non_repairable";

export type UnifiedSignalItem = {
  id: string;
  category: "local_declarative" | "managed_browser" | "client_gateway" | "network_probe" | "system_info";
  repairCapability: UnifiedRepairCapability;
  required: boolean;
  status: UnifiedItemStatus;
  detail: string;
  evidenceSource: string;
  isStale: boolean;
};

export type ConsistencyScore = {
  score: number | null;
  passed: number;
  applicable: number;
  unverified: number;
  failed: number;
  notApplicable: number;
  requiredApplicable: number;
  requiredUnverified: number;
  requiredFailed: number;
  canShowFullScore: boolean;
};

export type UnifiedEvaluationResult = {
  catalogCount: number;
  items: UnifiedSignalItem[];
  consistencyScore: ConsistencyScore;
  requiresLocalModification: boolean;
  managedBrowserState: string;
  nativeDesktopRequest: string;
  simulationSelfCheck: {
    available: boolean;
    httpStatus: number | null;
    receivedLanguage: string | null;
    receivedLocale: string | null;
    passed: boolean;
  };
  realTriggerPreserved: boolean;
  externalProbes: {
    site: string;
    siteDetail: string;
    dns: string;
    dnsDetail: string;
    ipv6: string;
    ipv6Detail: string;
  };
};

export const SIGNAL_CATALOG_49: ReadonlyArray<{
  id: string;
  category: UnifiedSignalItem["category"];
  repairCapability: UnifiedRepairCapability;
  required: boolean;
}>;

export function canonicalizeTag(tag: string | null | undefined): string | null;
export function parseAcceptLanguage(header: string | null | undefined): string[];
export function normalizeLanguageList(input: string | string[] | null | undefined): string[];
export function deriveLanguageVariant(tag: string | null | undefined): string;
export function computeConsistencyScore(items: UnifiedSignalItem[]): ConsistencyScore;
export function evaluateUnifiedEnvironment(input?: Record<string, unknown>): UnifiedEvaluationResult;
