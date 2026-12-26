// Runtime limits, read from the environment on each call so tests/.env changes apply without code changes.
const num = (name: string, fallback: number) => {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v >= 0 && process.env[name] !== undefined && process.env[name] !== "" ? v : fallback;
};
export const limits = {
  /** Max seconds for a single model call before it is abandoned. */
  llmTimeoutS: () => num("ZUME_LLM_TIMEOUT_S", 20),
  /** Retries after a failed/timed-out model call (0 = none). */
  llmRetries: () => Math.floor(num("ZUME_LLM_RETRIES", 1)),
  /** Max seconds to read an uploaded CV (much more output than a resume plan). */
  importTimeoutS: () => num("ZUME_IMPORT_TIMEOUT_S", 120),
  /** Max seconds for an entire run (all model calls, compiles, fitting). */
  runTimeoutS: () => num("ZUME_RUN_TIMEOUT_S", 60),
};
