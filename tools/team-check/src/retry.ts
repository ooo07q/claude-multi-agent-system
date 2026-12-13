// Runs a check again when its first run was inconclusive.

import { isInconclusive, type CheckResult } from "./judge.ts";

/**
 * Haiku sometimes ignores the instruction and never makes the call, which says
 * nothing about the team. Such a run is retried once; a conclusive result is final.
 */
export async function retryInconclusive(run: () => Promise<CheckResult>): Promise<CheckResult> {
  const first = await run();
  if (!isInconclusive(first)) return first;
  const second = await run();
  return isInconclusive(second) ? second : { ...second, detail: `${second.detail} (after one inconclusive run)` };
}
