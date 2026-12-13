// Puts files in place for the duration of a run, then restores the previous
// state byte-for-byte: original bytes come back, files and directories that
// did not exist are removed. Used to touch the user's real ~/.claude safely.
//
// Before anything is changed, the original state is written to a journal on
// disk. If the process dies without restoring (SIGKILL, power loss), the next
// call restores from that journal before doing anything else.

import { existsSync, mkdirSync, readFileSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export type TemporaryFile = { path: string; content: string };

export type TemporaryFilesOptions = {
  /** Where to keep the restore journal. Without it, a hard kill cannot be recovered. */
  journal?: string;
};

type Snapshot = { path: string; original: string | null; createdDirs: string[] }; // original is base64

function missingDirs(dir: string): string[] {
  const dirs: string[] = [];
  while (!existsSync(dir)) {
    dirs.push(dir);
    dir = dirname(dir);
  }
  return dirs; // deepest first
}

function snapshot(path: string): Snapshot {
  return {
    path,
    original: existsSync(path) ? readFileSync(path).toString("base64") : null,
    createdDirs: missingDirs(dirname(path)),
  };
}

function restore(s: Snapshot): void {
  if (s.original !== null) {
    const original = Buffer.from(s.original, "base64");
    writeFileSync(s.path, original);
    if (!readFileSync(s.path).equals(original)) {
      throw new Error(`restore mismatch: ${s.path} differs from its backup`);
    }
  } else {
    rmSync(s.path, { force: true });
  }
  for (const dir of s.createdDirs) if (existsSync(dir)) rmdirSync(dir);
}

/** Restores every snapshot, newest first; one failure does not stop the rest. */
function restoreAll(snapshots: Snapshot[]): void {
  const errors: unknown[] = [];
  for (const s of [...snapshots].reverse()) {
    try {
      restore(s);
    } catch (err) {
      errors.push(err);
    }
  }
  if (errors.length) throw new AggregateError(errors, `could not restore ${errors.length} file(s)`);
}

type Journal = { pid: number; snapshots: Snapshot[] };

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

function recoverFromJournal(journal: string): void {
  if (!existsSync(journal)) return;
  const { pid, snapshots } = JSON.parse(readFileSync(journal, "utf8")) as Journal;
  if (isAlive(pid)) throw new Error(`another run (pid ${pid}) is already running; journal ${journal}`);
  restoreAll(snapshots);
  rmSync(journal);
}

export async function withTemporaryFiles<T>(
  files: TemporaryFile[],
  run: () => Promise<T>,
  options: TemporaryFilesOptions = {},
): Promise<T> {
  const { journal } = options;
  if (journal) recoverFromJournal(journal);

  const snapshots: Snapshot[] = [];
  let restored = false;
  const finish = () => {
    if (restored) return;
    restored = true;
    restoreAll(snapshots);
    if (journal) rmSync(journal, { force: true });
  };
  const signals: NodeJS.Signals[] = ["SIGINT", "SIGTERM", "SIGHUP"];
  const onSignal = (signal: NodeJS.Signals) => {
    try {
      finish();
    } catch (err) {
      console.error(err);
    }
    process.kill(process.pid, signal);
  };
  for (const sig of signals) process.once(sig, onSignal);
  try {
    for (const file of files) {
      // Record the original state (and journal it) before changing anything.
      snapshots.push(snapshot(file.path));
      if (journal) writeFileSync(journal, JSON.stringify({ pid: process.pid, snapshots } satisfies Journal));
      mkdirSync(dirname(file.path), { recursive: true });
      writeFileSync(file.path, file.content);
    }
    return await run();
  } finally {
    for (const sig of signals) process.off(sig, onSignal);
    finish();
  }
}
