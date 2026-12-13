import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { withTemporaryFiles } from "../src/temporary-files.ts";

// A temp dir stands in for ~/.claude so the real one is never touched.
function fakeHome(): string {
  return mkdtempSync(join(tmpdir(), "team-check-home-"));
}

test("an existing file is replaced during the run and restored byte-for-byte afterwards", async () => {
  const home = fakeHome();
  const settings = join(home, "settings.json");
  const original = Buffer.from('{\n  "model": "opus"\n}\né\u0000', "utf8");
  writeFileSync(settings, original);

  let seenDuringRun = "";
  await withTemporaryFiles([{ path: settings, content: '{"agent":"lead"}' }], async () => {
    seenDuringRun = readFileSync(settings, "utf8");
  });

  assert.equal(seenDuringRun, '{"agent":"lead"}');
  assert.deepEqual(readFileSync(settings), original);
});

test("a file and directories that did not exist before are gone afterwards", async () => {
  const home = fakeHome();
  const agentFile = join(home, "agents", "lead.md");

  await withTemporaryFiles([{ path: agentFile, content: "---\nname: lead\n---\n" }], async () => {
    assert.ok(existsSync(agentFile));
  });

  assert.equal(existsSync(join(home, "agents")), false);
  assert.deepEqual(readdirSync(home), []);
});

test("files are restored even when the run throws, and the error still surfaces", async () => {
  const home = fakeHome();
  mkdirSync(join(home, "agents"));
  const agentFile = join(home, "agents", "lead.md");
  writeFileSync(agentFile, "real global lead\n");

  await assert.rejects(
    withTemporaryFiles([{ path: agentFile, content: "test lead\n" }], async () => {
      throw new Error("claude crashed");
    }),
    /claude crashed/,
  );

  assert.equal(readFileSync(agentFile, "utf8"), "real global lead\n");
});

test("a run killed before it could restore is restored at the start of the next run", async () => {
  const home = fakeHome();
  const journal = join(fakeHome(), "journal.json");
  const settings = join(home, "settings.json");
  const agentFile = join(home, "agents", "lead.md");
  writeFileSync(settings, "original settings\n");

  // A real child process installs the files, then is SIGKILLed mid-run.
  const moduleUrl = new URL("../src/temporary-files.ts", import.meta.url).href;
  const child = spawnSync(process.execPath, [
    "--input-type=module",
    "-e",
    `import { withTemporaryFiles } from ${JSON.stringify(moduleUrl)};
     await withTemporaryFiles(
       [{ path: ${JSON.stringify(settings)}, content: "test settings\\n" },
        { path: ${JSON.stringify(agentFile)}, content: "test lead\\n" }],
       async () => process.kill(process.pid, "SIGKILL"),
       { journal: ${JSON.stringify(journal)} },
     );`,
  ]);
  assert.equal(child.signal, "SIGKILL");
  assert.equal(readFileSync(settings, "utf8"), "test settings\n");

  await withTemporaryFiles([], async () => {}, { journal });

  assert.equal(readFileSync(settings, "utf8"), "original settings\n");
  assert.equal(existsSync(join(home, "agents")), false);
  assert.equal(existsSync(journal), false);
});

test("one file failing to restore does not stop the others from being restored", async () => {
  const home = fakeHome();
  const blocked = join(home, "blocked", "x.md");
  const agentFile = join(home, "agents", "lead.md");

  await assert.rejects(
    withTemporaryFiles(
      [
        { path: agentFile, content: "test lead\n" },
        { path: blocked, content: "x\n" },
      ],
      async () => {
        // Make the second file's directory un-removable by adding a stray file.
        writeFileSync(join(home, "blocked", "stray"), "");
      },
    ),
  );

  assert.equal(existsSync(join(home, "agents")), false);
});

test("a journal owned by a still-running process is left alone and the new run refuses to start", async () => {
  const home = fakeHome();
  const journal = join(fakeHome(), "journal.json");
  const settings = join(home, "settings.json");
  writeFileSync(settings, "original settings\n");

  await withTemporaryFiles(
    [{ path: settings, content: "test settings\n" }],
    async () => {
      await assert.rejects(withTemporaryFiles([], async () => {}, { journal }), /already running/);
      assert.equal(readFileSync(settings, "utf8"), "test settings\n");
    },
    { journal },
  );

  assert.equal(readFileSync(settings, "utf8"), "original settings\n");
});
