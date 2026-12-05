import { compareSemver, parseSemver } from "@/lib/semver";
import type { UpdateStatus } from "@/lib/types";
import { HOST_VERSION } from "@/lib/version";

export const RELEASES_REPO = "brandondonofrio1998-code/AgenticRoom";
const LATEST_RELEASE = `https://api.github.com/repos/${RELEASES_REPO}/releases/latest`;
export const CACHE_MS = 30 * 60 * 1000;
/** A failed check is retried soon: an offline start must not hide an update for half an hour. */
export const FAILED_CACHE_MS = 30 * 1000;

type Release = { tag_name?: string; body?: string | null; html_url?: string };

let cached: { at: number; status: UpdateStatus } | null = null;

export function forgetUpdateCheck(): void {
  cached = null;
}

export async function checkUpdates(force = false): Promise<UpdateStatus> {
  if (!force && cached && Date.now() - cached.at < (cached.status.state === "unreachable" ? FAILED_CACHE_MS : CACHE_MS)) return cached.status;
  const checkedAt = new Date().toISOString();
  let status: UpdateStatus;
  try {
    const response = await fetch(LATEST_RELEASE, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "AgenticRoom" },
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error(`GitHub answered ${response.status}.`);
    status = fromRelease((await response.json()) as Release, checkedAt);
  } catch {
    status = {
      current: HOST_VERSION,
      latest: null,
      notes: "AgenticRoom could not reach GitHub Releases.",
      url: null,
      state: "unreachable",
      checkedAt,
    };
  }
  cached = { at: Date.now(), status };
  return status;
}

export function fromRelease(release: Release, checkedAt: string): UpdateStatus {
  const latest = (release.tag_name || "").replace(/^v/, "");
  if (!parseSemver(latest)) throw new Error("The latest release has no version tag.");
  return {
    current: HOST_VERSION,
    latest,
    notes: (release.body || "").trim(),
    url: release.html_url || null,
    state: compareSemver(latest, HOST_VERSION) > 0 ? "available" : "current",
    checkedAt,
  };
}
