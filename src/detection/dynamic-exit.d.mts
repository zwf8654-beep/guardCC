export const DEFAULT_SAMPLE_TTL_MS: number;

export function computeOffsetMinutes(timeZone: string | null | undefined, at?: string | number | Date): number | null;
export function isValidIanaTimezone(timeZone: string | null | undefined): boolean;

export type DynamicExitObservation = {
  ip: string;
  countryCode: string;
  countryName: string;
  region: string | null;
  city: string | null;
  timezone: string;
  offsetMinutes: number;
  asn: string | null;
  org: string | null;
  isp: string | null;
  domain: string | null;
  hosting: boolean;
  sampledAt: string;
  expiresAt: string;
  source: string;
};

export type DynamicExitReference = DynamicExitObservation & {
  windowsTimezone: string | null;
  referenceLocale: string;
  language: string;
  locale: string;
};

export type DynamicExitResolution = {
  status: "ready" | "pending" | "conflict" | "blocked" | "needsAnchor" | "unsupportedField";
  reason: string | null;
  forbidApply: boolean;
  historyIsCurrent: boolean;
  historyObservation: DynamicExitObservation | null;
  currentObservation: DynamicExitObservation | null;
  diagnosticReference: DynamicExitReference | null;
  usableTimezone: string | null;
  windowsTimezone: string | null;
  referenceLocale: string | null;
  offsetMinutes?: number;
  allowed?: boolean;
  violation?: string | null;
  anchorUnchanged?: boolean;
  needsAnchorBind?: boolean;
  directFallback?: boolean;
  circuitBreakPreserved?: boolean;
  unifiedTarget?: null;
  anchor?: unknown;
  sampledAt: string;
  expiresAt: string;
  source: string;
};

export function resolveDynamicExit(exit: unknown, options?: Record<string, unknown>): DynamicExitResolution;
export function createSamplingTracker(options?: { sessionId?: string; protectionEnabled?: boolean }): Record<string, unknown>;
