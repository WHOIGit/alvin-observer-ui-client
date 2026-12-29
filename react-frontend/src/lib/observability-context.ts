export interface ObservabilityContext {
  station?: string | null;
  dive?: string | null;
  cruise?: string | null;
  sessionId?: string | null;
}

let current: ObservabilityContext = {};

export function stationIdToRole(
  stationId?: string | null
): "pilot" | "port" | "stbd" | "observer-unassigned" {
  if (stationId === "PL") return "pilot";
  if (stationId === "P") return "port";
  if (stationId === "S") return "stbd";
  return "observer-unassigned";
}

export function setObservabilityContext(next: ObservabilityContext): void {
  current = { ...current, ...next };
}

export function resetObservabilityContext(): void {
  current = {};
}

export function getObservabilitySessionId(): string | null {
  return current.sessionId || null;
}

export function getObservabilityAttributes(
  fallbackStation?: string
): Record<string, string> {
  const attrs: Record<string, string> = {};
  const station = current.station || fallbackStation;
  if (station) attrs["alvin.station"] = station;
  if (current.dive) attrs["alvin.dive"] = current.dive;
  if (current.cruise) attrs["alvin.cruise"] = current.cruise;
  return attrs;
}
