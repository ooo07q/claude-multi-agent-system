// Token usage of one transcript: a main session (~/.claude/projects/<project>/<session>.jsonl)
// or an expert run (~/.claude/projects/<project>/<session>/subagents/agent-*.jsonl).

export type TranscriptUsage = {
  /** Everything the session read before its first reply: the three input fields of the first model call. */
  firstTurnInput: number | undefined;
  calls: number;
  input: number;
  cacheCreation: number;
  cacheRead: number;
  output: number;
};

type Usage = {
  input_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
  output_tokens?: number;
};

export function transcriptUsage(jsonl: string): TranscriptUsage {
  const total: TranscriptUsage = { firstTurnInput: undefined, calls: 0, input: 0, cacheCreation: 0, cacheRead: 0, output: 0 };
  // One model call with several content blocks is recorded as several lines with the same id and usage.
  const seen = new Set<string>();
  for (const line of jsonl.split("\n")) {
    if (!line.trim()) continue;
    const entry = JSON.parse(line) as { type?: string; message?: { id?: string; usage?: Usage } };
    const u = entry.type === "assistant" ? entry.message?.usage : undefined;
    if (!u) continue;
    const id = entry.message?.id;
    if (id !== undefined) {
      if (seen.has(id)) continue;
      seen.add(id);
    }
    const input = u.input_tokens ?? 0;
    const created = u.cache_creation_input_tokens ?? 0;
    const read = u.cache_read_input_tokens ?? 0;
    total.firstTurnInput ??= input + created + read;
    total.calls++;
    total.input += input;
    total.cacheCreation += created;
    total.cacheRead += read;
    total.output += u.output_tokens ?? 0;
  }
  return total;
}
