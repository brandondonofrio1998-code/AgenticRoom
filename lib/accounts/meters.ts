import type { UsageView } from "@/lib/types";

export function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, Math.round(value)));
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Grok's billing payload reports how much of the pool is used. Remaining is the complement. */
export function grokRemaining(body: unknown): UsageView {
  const root = asRecord(body);
  const config = asRecord(root?.config) || root;
  const used = asNumber(config?.creditUsagePercent);
  if (used == null) {
    return {
      remainingPercent: null,
      summary: "No percent yet",
      detail: "Grok did not include a remaining percent for this account.",
    };
  }
  const remaining = clampPercent(100 - used);
  const period = asRecord(config?.currentPeriod);
  const end = typeof period?.end === "string" ? period.end : "";
  return {
    remainingPercent: remaining,
    summary: `${remaining}% left`,
    detail: end ? `Resets ${end}` : "Shared weekly pool",
  };
}

export function deepseekBalance(body: unknown): UsageView {
  const infos = asRecord(body)?.balance_infos;
  const first = Array.isArray(infos) ? asRecord(infos[0]) : null;
  const total = typeof first?.total_balance === "string" ? first.total_balance : "";
  if (!total) {
    return {
      remainingPercent: null,
      summary: "No balance yet",
      detail: "Deepseek did not report a balance.",
    };
  }
  const currency = typeof first?.currency === "string" ? first.currency : "";
  return {
    remainingPercent: null,
    summary: `${total} ${currency}`.trim(),
    detail: "Account balance. Deepseek does not report a percent of a plan.",
  };
}

export function kimiBalance(body: unknown): UsageView {
  const data = asRecord(asRecord(body)?.data) || asRecord(body);
  const available = asNumber(data?.available_balance);
  if (available == null) {
    return {
      remainingPercent: null,
      summary: "No balance yet",
      detail: "Kimi did not report a balance.",
    };
  }
  return {
    remainingPercent: null,
    summary: `$${available.toFixed(2)} left`,
    detail: "Cash and voucher balance. Kimi does not report a percent of a plan.",
  };
}

export type ListedModel = { id: string; name: string };

export function listedModels(body: unknown): ListedModel[] {
  const root = asRecord(body);
  const rows = Array.isArray(root?.models) ? root.models : Array.isArray(root?.data) ? root.data : [];
  const models: ListedModel[] = [];
  for (const row of rows) {
    const record = asRecord(row);
    if (!record) continue;
    if (record.visibility && record.visibility !== "list") continue;
    const slug = record.slug || record.id || record.name;
    if (typeof slug !== "string" || !slug.trim()) continue;
    const id = slug.replace(/^models\//, "");
    const name = typeof record.display_name === "string"
      ? record.display_name
      : typeof record.displayName === "string"
        ? record.displayName
        : id;
    models.push({ id, name });
  }
  return models.slice(0, 40);
}
