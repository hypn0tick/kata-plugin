import { expect, test } from "bun:test";
import { v2Fixture } from "./v2-fixture";

// The omp todo backend against a real Kata: a whole-list write that leaves out an open child of the plan parent omp never listed, under each
// externalTasks policy. `import` (the default) adds the scoped child to the list omp commits; `refuse` keeps 6.3.0's refusal; an omp older
// than the corrected list falls back to refuse with one notice.
const { host, issue, titles } = v2Fixture();

const contents = (app: { list(): { tasks: { content: string }[] }[] }) => app.list().flatMap(phase => phase.tasks.map(task => task.content));

/** Runs `body` with `name` set (undefined: unset), restoring what was there. */
async function withEnv(name: string, value: string | undefined, body: () => Promise<void>): Promise<void> {
  const saved = process.env[name];
  if (value === undefined) delete process.env[name]; else process.env[name] = value;
  try { await body(); } finally { if (saved === undefined) delete process.env[name]; else process.env[name] = saved; }
}
const withPolicy = (value: string | undefined, body: () => Promise<void>) => withEnv("KATA_OMP_EXTERNAL_TASKS", value, body);

// A plan with one item, and an extra open child of its parent, a plan task (its phase set) that omp's list never held.
async function planWithExtra(options: { ompVersion?: string | null } = {}) {
  const app = host(options); await app.event("session_start");
  const parent = await app.init(["Write parser"]);
  const before = new Set(await titles(parent));
  await issue("Extra", { parent, meta: ["todo.phase=Tasks"] });
  const extra = (await titles(parent)).find(title => !before.has(title))!;
  return { app, parent, extra };
}

test("import (the default) adds a scoped external child to the list omp commits, once, on an omp above the corrected-list sentinel", async () => {
  await withPolicy(undefined, async () => {
    const { app, parent, extra } = await planWithExtra({ ompVersion: "999.9.0" });
    const call = await app.call({ op: "init", items: ["Write parser"] });
    expect(call.isError, call.content[0].text).toBeUndefined();
    expect(contents(app)).toContain(extra);
    // omp's commit of the corrected list mirrors it: the child the plan already holds is matched, not created again.
    expect((await titles(parent)).filter(title => title === extra)).toHaveLength(1);
  });
});

test("an omp that reports no version fails closed: import refuses and says the version is unknown", async () => {
  await withPolicy(undefined, async () => {
    const { app, extra } = await planWithExtra({ ompVersion: null });
    const call = await app.call({ op: "init", items: ["Write parser"] });
    expect(call.isError).toBe(true);
    expect(call.content[0].text).toContain("never in your list");
    expect(contents(app)).not.toContain(extra);
    expect(app.notices.filter(args => /does not report its version/.test(String(args[0])))).toHaveLength(1);
  });
});

test("refuse keeps the refusal for the same list", async () => {
  await withPolicy("refuse", async () => {
    const { app, extra } = await planWithExtra();
    const call = await app.call({ op: "init", items: ["Write parser"] });
    expect(call.isError).toBe(true);
    expect(call.content[0].text).toContain("never in your list");
    expect(call.content[0].text).toContain(extra);
    expect(contents(app)).not.toContain(extra);
  });
});

test("ignore lets the write through without refusing or adding the task", async () => {
  await withPolicy("ignore", async () => {
    const { app, extra } = await planWithExtra();
    const call = await app.call({ op: "init", items: ["Write parser"] });
    expect(call.isError, call.content[0].text).toBeUndefined();
    expect(contents(app)).not.toContain(extra);
  });
});

test("on an omp before the corrected list, import refuses and says so once", async () => {
  await withPolicy(undefined, async () => {
    const { app, extra } = await planWithExtra({ ompVersion: "19.7.0" });
    const first = await app.call({ op: "init", items: ["Write parser"] });
    expect(first.isError).toBe(true);
    expect(first.content[0].text).toContain("never in your list");
    expect(first.content[0].text).toContain(extra);
    // The notice explains the fallback once per session, however many writes follow.
    await app.call({ op: "init", items: ["Write parser"] });
    expect(app.notices.filter(args => /ignores a todo backend's corrected list/.test(String(args[0])))).toHaveLength(1);
  });
});
