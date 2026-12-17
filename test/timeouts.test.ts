import { test, expect } from "bun:test";
import { loadCV } from "../src/server/cv";
import { AnthropicLLM, MockLLM, type LLM, type PlanRequest } from "../src/server/llm";
import { runPipeline } from "../src/server/pipeline";
import { limits } from "../src/server/config";

const cv = loadCV();
const req = (over: Partial<PlanRequest> = {}): PlanRequest => ({ jd: "Engineer at Acme", includeSummary: true, cv, ...over });

test("limits default to 20s call, 1 retry, 60s run, and are env-configurable", () => {
  const saved = { ...process.env };
  try {
    delete process.env.ZUME_LLM_TIMEOUT_S; delete process.env.ZUME_LLM_RETRIES; delete process.env.ZUME_RUN_TIMEOUT_S;
    expect([limits.llmTimeoutS(), limits.llmRetries(), limits.runTimeoutS()]).toEqual([20, 1, 60]);
    process.env.ZUME_LLM_TIMEOUT_S = "5"; process.env.ZUME_LLM_RETRIES = "0"; process.env.ZUME_RUN_TIMEOUT_S = "30";
    expect([limits.llmTimeoutS(), limits.llmRetries(), limits.runTimeoutS()]).toEqual([5, 0, 30]);
    process.env.ZUME_LLM_TIMEOUT_S = "garbage";
    expect(limits.llmTimeoutS()).toBe(20);
  } finally { process.env = saved; }
});

test("a hung model call times out, retries once, then fails with a clear error", async () => {
  let hits = 0;
  const server = Bun.serve({ port: 0, fetch: () => { hits++; return new Promise<Response>(() => {}); } }); // never responds
  try {
    const llm = new AnthropicLLM("m", "sk-test", { baseURL: `http://localhost:${server.port}`, timeoutS: 0.3, retries: 1 });
    const t0 = Date.now();
    await expect(llm.plan(req())).rejects.toThrow("timed out after 0.3s (retried 1x)");
    expect(hits).toBe(2); // original + exactly one retry
    expect(Date.now() - t0).toBeLessThan(5000);
  } finally { server.stop(true); }
}, 15000);

class HangingLLM implements LLM {
  model = "hang";
  plan(r: PlanRequest) { return new Promise<never>((_, rej) => r.signal?.addEventListener("abort", () => rej(r.signal!.reason))); }
}

test("run deadline aborts an in-flight model call", async () => {
  const ac = new AbortController();
  setTimeout(() => ac.abort(new Error("Run exceeded the 60s limit")), 150);
  await expect(runPipeline({ cv, llm: new HangingLLM(), jd: "x", includeSummary: true, dir: "data/test-runs/to1", date: "26.12.16", signal: ac.signal })).rejects.toThrow("Run exceeded the 60s limit");
});

test("run deadline stops the fit loop between compiles", async () => {
  const ac = new AbortController();
  ac.abort(new Error("Run exceeded the 60s limit"));
  await expect(runPipeline({ cv, llm: new MockLLM(), jd: "Engineer at Acme", includeSummary: true, dir: "data/test-runs/to2", date: "26.12.16", signal: ac.signal })).rejects.toThrow("Run exceeded");
});
