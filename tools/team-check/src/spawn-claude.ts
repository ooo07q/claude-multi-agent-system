import { spawn } from "node:child_process";

/** Runs claude and resolves with its stdout; a non-zero exit (e.g. max turns reached) still leaves a judgeable stream. */
export function spawnClaude(
  claude: string,
  cwd: string,
  args: string[],
  env: NodeJS.ProcessEnv = process.env,
): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(claude, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", reject);
    child.on("close", () =>
      stdout.trim() ? resolvePromise(stdout) : reject(new Error(stderr.trim() || "claude produced no output")),
    );
  });
}
