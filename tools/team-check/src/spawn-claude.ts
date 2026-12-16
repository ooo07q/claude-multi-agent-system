import { spawn } from "node:child_process";

/**
 * Runs claude and resolves with its stdout; a non-zero exit (e.g. max turns reached) still leaves a judgeable stream.
 * With stopWhen, the run is ended as soon as the complete lines so far satisfy it, and resolves with those lines.
 */
export function spawnClaude(
  claude: string,
  cwd: string,
  args: string[],
  env: NodeJS.ProcessEnv = process.env,
  stopWhen?: (completeLines: string) => boolean,
): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(claude, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let stopped = false;
    child.stdout.on("data", (d) => {
      if (stopped) return;
      stdout += d;
      if (!stopWhen) return;
      const complete = stdout.slice(0, stdout.lastIndexOf("\n") + 1);
      if (complete && stopWhen(complete)) {
        stopped = true;
        stdout = complete;
        child.kill("SIGTERM");
      }
    });
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", reject);
    child.on("close", () =>
      stdout.trim() ? resolvePromise(stdout) : reject(new Error(stderr.trim() || "claude produced no output")),
    );
  });
}
