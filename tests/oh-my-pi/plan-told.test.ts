import { expect, test } from "bun:test";
import type { Plan, Task } from "../../plugins/oh-my-pi/core/model";
import { planOutline } from "../../plugins/oh-my-pi/core/plan-outline";
import { delegatedMark, nativePlanText, NATIVE_WORDING } from "../../plugins/oh-my-pi/core/wording";
import { OPEN } from "../../plugins/oh-my-pi/core/status";
import { promptReplay } from "../../plugins/oh-my-pi/src/prompt-replay";
import { byText, shortList } from "../../plugins/oh-my-pi/src/todo-call";

// What the model is told of the plan, from the prompt and from its todo results, over the entries omp keeps. No Kata and no clock.
type Message = { role: string; toolCallId: string };
type Entry = { id: string; type: string; customType?: string; content?: string; details?: unknown; data?: unknown; message?: Message };
const WHOLE = "Current plan (refs in parentheses)";
const titleOf = (at: number) => `Item ${at}: ${"what is to be done here and why it matters ".repeat(5)}end ${at}`;
const taskOf = (at: number, status: Task["status"] = "pending"): Task => ({ ref: `proj#i${at}`, content: titleOf(at), phase: `Phase ${at % 5}`, status });
const planOf = (tasks: Task[]): Plan => ({ parent: "proj#plan", workspace: "/work", tasks });
const isDelegated = (t: Task) => !!t.delegated && OPEN.has(t.status);
const delegation = (t: Task) => isDelegated(t) ? delegatedMark("Fixer") : "";
const outlineOf = (plan: Plan) => planOutline(plan, NATIVE_WORDING, delegation, isDelegated);

function session(plan: Plan, entries: Entry[] = []) {
  let branch = entries, made = entries.length, calls = 0;
  const add = (entry: Omit<Entry, "id">) => { branch = [...branch, { id: `e${++made}`, ...entry }]; };
  const replay = promptReplay({ delivered: () => undefined }, (customType, data) => add({ type: "custom", customType, data: JSON.parse(JSON.stringify(data)) }));
  const ctx = { agent: { id: "main", kind: "main" }, sessionManager: { getBranch: () => branch } };
  const app = {
    plan, add,
    get branch() { return branch; },
    set branch(next: Entry[]) { branch = next; },
    /** A prompt of the user's: what the hook answers, on the branch unless omp discards it. */
    prompt({ discard = false } = {}): { message?: string; system: string[] } {
      const outline = outlineOf(app.plan);
      const answer = replay.build({ systemPrompt: ["base"] }, ctx, { plan: outline.text, outline, todoRules: "rules" }, true);
      if (answer?.message && !discard) add({ type: "custom_message", ...JSON.parse(JSON.stringify(answer.message)) });
      add({ type: "message", message: { role: "assistant", toolCallId: "" } });
      return { message: answer?.message?.content, system: answer?.systemPrompt ?? [] };
    },
    /** A todo call of the model's: what its result tells. `commit` puts the result on the branch. */
    result({ discard = false } = {}): { text?: string; commit: () => void } {
      const toolCallId = `call-${++calls}`, text = replay.planResult(ctx, outlineOf(app.plan), toolCallId);
      const commit = () => add({ type: "message", message: { role: "toolResult", toolCallId } });
      if (!discard) commit();
      return { text, commit };
    },
  };
  return app;
}
const long = () => planOf(Array.from({ length: 800 }, (_, at) => taskOf(at, at % 5 < 3 ? "completed" : "pending")));

test("a plan of 800 items with one state changed is told in under 1 KB, by prompt and by result, and nothing is told without a change", () => {
  const app = session(long());
  const first = app.prompt().message!;
  expect(first).toContain(WHOLE);
  // Open items with their whole text; a closed one is only counted.
  expect(first).toContain(`[ ] ${titleOf(3)} (proj#i3)`);
  expect(first).not.toContain("proj#i0)");
  expect(first).toContain("Phase 0 (160/160 done)");
  expect(first.length).toBeLessThan(nativePlanText(app.plan, NATIVE_WORDING, delegation, isDelegated).length / 2);
  expect(app.prompt().message).toBeUndefined();
  expect(app.result().text).toBeUndefined();

  app.plan.tasks[3]!.status = "in_progress";
  const started = app.prompt().message!;
  expect(started.length).toBeLessThan(1000);
  expect(started).toContain("[/] Item 3:");
  expect(started).toContain("(proj#i3)");
  expect(app.prompt().message).toBeUndefined();

  app.plan.tasks[3]!.status = "completed";
  const done = app.result().text!;
  expect(done.length).toBeLessThan(1000);
  expect(done).toContain("[x] Item 3:");
  expect(done).toContain("481/800 done");
  expect(app.prompt().message).toBeUndefined();
});

test("a change of holder, blocker or text, an added, a dropped, a removed and a moved item are each told", () => {
  const app = session(planOf(Array.from({ length: 60 }, (_, at) => taskOf(at))));
  app.prompt();
  const told = (change: () => void) => { change(); const text = app.prompt().message!; expect(text).not.toContain(WHOLE); expect(text).not.toContain("(proj#i59)"); return text; };
  const { tasks } = app.plan;
  expect(told(() => { tasks[1]!.holder = "other-session"; })).toContain("held by session other-session");
  expect(told(() => { tasks[1]!.holder = undefined; tasks[1]!.delegated = true; })).toContain("delegated to Fixer");
  expect(told(() => { tasks[2]!.status = "blocked"; tasks[2]!.blocker = "waits for the card"; })).toContain("[!] Item 2:");
  expect(told(() => { tasks[4]!.waiting = true; tasks[4]!.prUrl = "https://example.com/pull/7"; })).toContain("waiting on merge of https://example.com/pull/7");
  // The model quotes a text whole or by ref, so a text it has not read comes whole.
  expect(told(() => { tasks[5]!.content = titleOf(500); })).toContain(`${titleOf(500)} (proj#i5)`);
  expect(told(() => { tasks.push(taskOf(100)); })).toContain(`${titleOf(100)} (proj#i100)`);
  expect(told(() => { tasks[6]!.status = "abandoned"; })).toContain("[~] Item 6:");
  expect(told(() => { tasks.splice(7, 1); })).toContain("Removed from the plan: proj#i7");
  expect(told(() => { tasks[7]!.phase = "Phase 0"; })).toMatch(/Phase 0 [^\n]*:\n  \[ \] Item 8:/);
  expect(told(() => { [tasks[10], tasks[15]] = [tasks[15]!, tasks[10]!]; })).toContain("New order: proj#i1, proj#i16, proj#i11");
});

test("the whole plan is told again after a compaction, a clear, a branch without it and a discarded answer, and only then", () => {
  const app = session(long());
  const change = (at: number) => { app.plan.tasks[at]!.status = "in_progress"; };
  expect(app.prompt({ discard: true }).message).toContain(WHOLE);
  expect(app.prompt().message).toContain(WHOLE);
  const start = app.branch;
  for (const type of ["compaction", "reset_boundary"]) {
    app.add({ type });
    expect(app.prompt().message).toContain(WHOLE);
    expect(app.prompt().message).toBeUndefined();
    // A result is an answer the model reads too.
    app.add({ type });
    expect(app.result().text).toContain(WHOLE);
    expect(app.prompt().message).toBeUndefined();
  }
  // /tree back to where the model had read the plan once: what changed since then, not the plan.
  app.branch = start;
  change(3);
  expect(app.prompt().message).toContain("(proj#i3)");
  // /tree to a point before any telling.
  app.branch = [{ id: "root", type: "message", message: { role: "user", toolCallId: "" } }];
  expect(app.prompt().message).toContain(WHOLE);
  // A discarded result told nothing: the next prompt says it.
  change(4);
  expect(app.result({ discard: true }).text).toContain("(proj#i4)");
  const next = app.prompt().message!;
  expect(next).toContain("(proj#i4)");
  expect(next).not.toContain(WHOLE);
});

test("an answer still to be committed that said otherwise is put right by the one after it", () => {
  const app = session(planOf(Array.from({ length: 60 }, (_, at) => taskOf(at))));
  app.prompt();
  // Two calls of one message: the first result says started, the second is made before the first is on the branch, with the item back as it was.
  app.plan.tasks[3]!.status = "in_progress";
  app.plan.tasks.push(taskOf(100));
  const first = app.result({ discard: true });
  app.plan.tasks[3]!.status = "pending";
  app.plan.tasks.pop();
  const second = app.result({ discard: true });
  first.commit(); second.commit();
  expect(second.text).toContain("[ ] Item 3:");
  expect(second.text).toContain("Removed from the plan: proj#i100");
  expect(app.prompt().message).toBeUndefined();
});

test("once the changes add up to the plan's size the whole plan is told, so the changes never cost more than it does", () => {
  const app = session(long());
  const size = app.prompt().message!.length;
  let since = 0, wholes = 0;
  for (let turn = 0; turn < 1500; turn++) {
    const task = app.plan.tasks[turn % 800]!;
    if (!OPEN.has(task.status)) continue;
    task.status = task.status === "pending" ? "in_progress" : "pending";
    const text = app.prompt().message!;
    if (text.includes(WHOLE)) { wholes++; expect(since).toBeGreaterThan(size * 0.9); since = 0; } else { since += text.length; expect(since).toBeLessThan(size * 1.1); }
  }
  expect(wholes).toBeGreaterThan(0);
});

test("a cleared plan is told once, and one Kata cannot give leaves what was told standing", () => {
  const app = session(long());
  app.prompt();
  app.plan = { ...app.plan, error: "Kata did not answer" };
  const failed = app.prompt().message!;
  expect(failed).toContain("Kata did not answer");
  expect(failed.length).toBeLessThan(1000);
  expect(app.prompt().message).toBeUndefined();
  delete app.plan.error;
  const back = app.prompt().message!;
  expect(back).toContain("480/800 done");
  expect(back.length).toBeLessThan(1000);
  expect(app.prompt().message).toBeUndefined();
});

// A reader that knows only what the messages said: the open items by ref, with the mark each was last shown with.
function reader() {
  const open = new Map<string, string>();
  return { open, read(text: string | undefined) {
    if (!text) return;
    if (text.includes(WHOLE)) open.clear();
    for (const line of text.split("\n")) {
      const item = /^  (\[.\]) .*\((proj#i\d+)\)/.exec(line), gone = /^Removed from the plan: (.*)$/.exec(line);
      if (item) { if (item[1] === "[x]" || item[1] === "[~]") open.delete(item[2]!); else open.set(item[2]!, item[1]!); }
      for (const ref of gone?.[1]!.split(", ") ?? []) open.delete(ref);
    }
  } };
}

test("over 50 turns with changes nothing sent before is changed, and what was told adds up to the plan at every turn", () => {
  const app = session(long()), model = reader();
  const MARKS: Record<string, string> = { pending: "[ ]", in_progress: "[/]", blocked: "[!]" };
  // The same choices in every run.
  let seed = 7;
  const pick = (below: number) => (seed = (seed * 48271) % 2147483647) % below;
  const sent = (entry: Entry) => entry.content ?? "";
  let system: string[] | undefined, before = "", added = 1000;
  for (let turn = 0; turn < 50; turn++) {
    for (let n = 0; n < 1 + pick(4); n++) {
      const at = pick(app.plan.tasks.length), task = app.plan.tasks[at]!;
      switch (pick(4)) {
        case 0: app.plan.tasks.push(taskOf(added++)); break;
        case 1: app.plan.tasks.splice(at, 1); break;
        default: task.status = (["pending", "in_progress", "completed", "abandoned", "blocked"] as const)[pick(5)]!;
      }
      if (pick(3) === 0) model.read(app.result().text);
    }
    const { message, system: now } = app.prompt();
    model.read(message);
    system ??= now;
    expect(now).toEqual(system);
    // Everything of the session as it was before this turn is still there, byte for byte.
    const all = JSON.stringify(app.branch).slice(0, -1);
    expect(all.startsWith(before)).toBe(true);
    before = all;
    const open = new Map(app.plan.tasks.filter(t => OPEN.has(t.status)).map(t => [t.ref, MARKS[t.status]!]));
    expect([...model.open].sort()).toEqual([...open].sort());
  }
  expect(app.branch.filter(entry => sent(entry).includes(WHOLE))).toHaveLength(1);
});

test("the log keeps no second copy of the plan, and a resumed session goes on from what it says", () => {
  const app = session(long());
  const first = app.prompt().message!;
  const saved = () => app.branch.map(entry => entry.details ?? entry.data).filter(Boolean);
  expect(JSON.stringify(saved())).not.toContain("what is to be done");
  expect(JSON.stringify(saved()).length).toBeLessThan(first.length / 5);
  const whole = JSON.stringify(saved()).length;
  for (let at = 0; at < 40; at++) { const task = app.plan.tasks.filter(t => OPEN.has(t.status))[at]!; task.status = "in_progress"; if (at % 2) app.result(); else app.prompt(); }
  expect(JSON.stringify(saved()).length - whole).toBeLessThan(40 * 400);
  // Another process, with nothing but the log.
  const resumed = session(app.plan, JSON.parse(JSON.stringify(app.branch)));
  expect(resumed.prompt().message).toBeUndefined();
  resumed.plan.tasks[3]!.status = "completed";
  const next = resumed.prompt().message!;
  expect(next).toContain("[x] Item 3:");
  expect(next.length).toBeLessThan(1000);
});

test("a log of an earlier plugin loads: its plan is told whole once, a cleared one is not cleared again, and a mark that cannot be read counts as none", () => {
  const plan = long(), old = nativePlanText(plan, NATIVE_WORDING, delegation, isDelegated);
  const entry = (details: unknown): Entry => ({ id: "old", type: "custom_message", customType: "kata-prompt", content: old, details });
  const app = session(plan, [entry({ inbox: "", plan: old })]);
  expect(app.prompt().message).toContain(WHOLE);
  expect(app.prompt().message).toBeUndefined();

  const none = (details: unknown) => promptReplay({ delivered: () => undefined }, () => undefined).build({ systemPrompt: [] }, { sessionManager: { getBranch: () => [entry(details)] } }, { plan: "" }, true)?.message?.content;
  expect(none({ inbox: "", plan: old })).toContain("plan has been cleared");
  expect(none({ inbox: "", plan: "" })).toBeUndefined();

  for (const broken of [{ since: 1, base: "missing" }, { since: 1, read: 7 }, { since: 1 }, 5]) expect(session(plan, [entry({ inbox: "", plan: broken })]).prompt().message).toContain(WHOLE);
});

test("a todo call names items by ref, and what names no single item goes to omp as it is", () => {
  const refs = new Map<string, string | undefined>([["Read the loader", "proj#ab12"], ["Fix, then test", "proj#cd34"], ["proj#tk01: first", "proj#tk01"], ["proj#tk01: second", "proj#tk01"], ["ab12", "proj#zz99"], ["Local", undefined]]);
  expect(byText({ op: "done", task: "proj#cd34" }, refs)).toEqual({ op: "done", task: "Fix, then test" });
  for (const name of ["#cd34", "cd34", "Proj#CD34", "`proj#cd34`", "Fix, then test (proj#cd34)"]) expect(byText({ op: "start", task: name }, refs)).toEqual({ op: "start", task: "Fix, then test" });
  expect(byText({ op: "drop", task: "proj#ab12, proj#cd34" }, refs)).toEqual({ op: "drop", task: ["Read the loader", "Fix, then test"] });
  expect(byText({ op: "rm", items: ["proj#ab12", "Local"] }, refs)).toEqual({ op: "rm", items: ["Read the loader", "Local"] });
  // An item's own text comes before a ref, two items of one ticket share a ref, and new items are texts.
  for (const call of [{ op: "done", task: "ab12" }, { op: "done", task: "proj#tk01" }, { op: "done", task: "Local" }, { op: "done", task: "proj#none" }, { op: "append", items: ["proj#ab12"] }, { op: "done", phase: "ab12" }, undefined]) expect(byText(call, refs)).toBeUndefined();
});

test("omp's repeated list is cut to its counts, and any other answer stays", () => {
  const phases = [{ name: "Work", tasks: [{ content: "One", status: "completed" as const }, { content: "Two", status: "in_progress" as const }, { content: "Three", status: "pending" as const }] }];
  const list = { type: "text", text: "Remaining items (2):\n  - Two [in_progress] (Work)\n  - Three [pending] (Work)" }, note = { type: "text", text: "a note" };
  expect(shortList([list, note], phases)).toEqual([{ type: "text", text: "Todo list saved: 1/3 done, 2 open. In progress: Two" }, note]);
  for (const text of ["Todo list cleared.", "Errors: Task \"x\" not found\nRemaining items (2):"]) expect(shortList([{ type: "text", text }], phases)).toEqual([{ type: "text", text }]);
});
