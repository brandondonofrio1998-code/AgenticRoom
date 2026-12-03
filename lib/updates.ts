import fs from "fs";
import path from "path";
import { compareSemver, parseSemver } from "@/lib/semver";
import type { UpdateStatus } from "@/lib/types";
import { HOST_VERSION } from "@/lib/version";

type Feed = { version?: string; notes?: string };

export async function checkUpdates(): Promise<UpdateStatus> {
  const checkedAt = new Date().toISOString();
  try {
    const feed = readLocalFeed();
    if (!feed.version || !parseSemver(feed.version)) {
      throw new Error("The update feed has no version.");
    }
    const state = compareSemver(feed.version, HOST_VERSION) > 0 ? "available" : "current";
    return {
      current: HOST_VERSION,
      latest: feed.version,
      notes: feed.notes || "",
      state,
      checkedAt,
    };
  } catch {
    return {
      current: HOST_VERSION,
      latest: null,
      notes: "AgenticRoom could not read the update feed.",
      state: "unreachable",
      checkedAt,
    };
  }
}

function readLocalFeed(): Feed {
  const file = path.join(process.cwd(), "seed", "update-feed.json");
  return JSON.parse(fs.readFileSync(file, "utf8")) as Feed;
}
