import { mkdirSync, writeFileSync } from "fs";

let chain: Promise<unknown> = Promise.resolve();
/** Tectonic runs one at a time (shared package cache). */
export function compileTeX(dir: string, tex: string, name = "resume"): Promise<string> {
  const job = chain.then(async () => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(`${dir}/${name}.tex`, tex);
    const proc = Bun.spawn(["tectonic", "-X", "compile", "--outdir", dir, `${dir}/${name}.tex`], { stdout: "pipe", stderr: "pipe" });
    const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
    if ((await proc.exited) !== 0) throw new Error(`tectonic failed:\n${(err || out).slice(-2000)}`);
    return `${dir}/${name}.pdf`;
  });
  chain = job.catch(() => {});
  return job;
}
