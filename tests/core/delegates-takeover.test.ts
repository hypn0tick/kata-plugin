import { expect, test } from "bun:test";
import { delegatesFixture } from "./delegates-fixture";
import { delegateKeys } from "../../core/model";
const DELEGATE = delegateKeys("omp");

// A `Kata takeover: <ref>` line moves an item a subagent holds to a new one; the old one then only comments on it.
const { show, lead, childRef, labels, reportsOf, resume, issue } = delegatesFixture();

const takeover = (ref: string) => `Carry on from the handoff: the widget is half built.\nKata takeover: ${ref}`;

// A lead with a plan item an "old" delegate holds and has worked on.
async function held(title: string, extra: { isTeammate?: boolean } = {}) {
  const a = lead(); const parent = await a.plan([title, "Lead step"]);
  const ref = await childRef(parent, title);
  await a.delegates.apply(a.started("old", title, extra));
  await a.delegates.apply({ type: "ranTool", id: "old" });
  return { a, ref };
}

// The successor's spawn as a host makes it: checked, then started as that call, then working.
async function succeed(a: ReturnType<typeof lead>, ref: string, id = "new") {
  const text = takeover(ref);
  await a.delegates.check([text], `call-${id}`, undefined);
  await a.delegates.apply(a.started(id, text, { call: `call-${id}`, index: 0 }));
  await a.delegates.apply({ type: "ranTool", id });
}

// What the successor holds, which nothing of the old agent may change from here on.
async function expectHeldBy(ref: string, id: string) {
  const view = await show(ref);
  expect(view.issue.status).toBe("open");
  expect(view.issue.metadata).toMatchObject({ [DELEGATE.subagent]: id, "todo.status": "in_progress" });
  expect(view.issue.metadata.teammate).toBe(`mate-${id}`);
  expect(view.issue.metadata["work.attention"] ?? "ok").toBe("ok");
  expect(labels(view)).not.toContain("needs-review");
}

test("a refused spawn of a delegated item names the takeover line", async () => {
  const { a, ref } = await held("Build the alpha widget");
  await expect(a.delegates.check([`task: ${ref}`], "again", undefined)).rejects.toThrow(`"Kata takeover: ${ref}"`);
});

test("a takeover line moves the item of a running delegate, whose last report and end then only comment", async () => {
  const { a, ref } = await held("Build the beta widget");
  await succeed(a, ref);
  await expectHeldBy(ref, "new");
  expect(a.delegates.assignment({ agent: { kind: "sub", id: "old" }, sessionManager: { getSessionId: () => "old" } })).toBeUndefined();
  await a.delegates.apply({ type: "reported", id: "old", text: "My last helper found the leak." });
  await a.delegates.apply({ type: "exited", id: "old", outcome: "completed" });
  await expectHeldBy(ref, "new");
  expect((await reportsOf(ref)).map(c => c.body)).toEqual(["Report from subagent old (after its item was handed over):\n\nMy last helper found the leak."]);
});

test("the old delegate failing after the handover leaves the item with its successor", async () => {
  const { a, ref } = await held("Build the gamma widget");
  await succeed(a, ref);
  await a.delegates.apply({ type: "exited", id: "old", outcome: "failed", reason: "context window exceeded" });
  await expectHeldBy(ref, "new");
});

test("a parked delegate woken after the handover neither takes the item back nor changes it", async () => {
  const { a, ref } = await held("Build the delta widget", { isTeammate: true });
  await a.delegates.apply({ type: "reported", id: "old", text: "First turn done." });
  await a.delegates.apply({ type: "exited", id: "old", outcome: "completed" });
  await succeed(a, ref);
  await expectHeldBy(ref, "new");
  await a.delegates.apply(a.started("old", "One more thing", { isTeammate: true }));
  await a.delegates.apply({ type: "ranTool", id: "old" });
  await a.delegates.apply({ type: "reported", id: "old", text: "Second turn done." });
  await a.delegates.apply({ type: "exited", id: "old", outcome: "completed" });
  await expectHeldBy(ref, "new");
  expect((await reportsOf(ref)).map(c => c.body)).toContain("Report from subagent old (after its item was handed over):\n\nSecond turn done.");
});

test("an item a dead delegate handed back is taken over, and its revival does not take it again", async () => {
  const { a, ref } = await held("Build the epsilon widget");
  await a.delegates.apply({ type: "exited", id: "old", outcome: "aborted" });
  await succeed(a, ref);
  await expectHeldBy(ref, "new");
  await a.delegates.apply(a.started("old", "Continue"));
  await a.delegates.apply({ type: "ranTool", id: "old" });
  await a.delegates.apply({ type: "exited", id: "old", outcome: "ended" });
  await expectHeldBy(ref, "new");
});

test("a lead restarted after the handover still only comments the old delegate's report", async () => {
  const { a, ref } = await held("Build the zeta widget");
  await succeed(a, ref);
  const b = await resume(a, { live: ["old", "new"] });
  await b.delegates.apply({ type: "reported", id: "old", text: "Done after the restart." });
  await b.delegates.apply({ type: "exited", id: "old", outcome: "completed" });
  await expectHeldBy(ref, "new");
  expect((await reportsOf(ref)).map(c => c.body)).toEqual(["Report from subagent old (after its item was handed over):\n\nDone after the restart."]);
});

test("a delegate whose own process did not see the handover reads it off the issue", async () => {
  const { a, ref } = await held("Build the eta widget");
  const before = structuredClone(a.entries);
  await succeed(a, ref);
  // The records as they were before the handover.
  const b = await resume(a, { entries: before, live: ["old"] });
  await b.delegates.apply({ type: "reported", id: "old", text: "Finished my part." });
  await b.delegates.apply({ type: "exited", id: "old", outcome: "completed" });
  await expectHeldBy(ref, "new");
  expect((await reportsOf(ref)).map(c => c.body)).toEqual(["Report from subagent old (after its item was handed over):\n\nFinished my part."]);
});

test("a ticket outside the plan is handed over", async () => {
  const a = lead(); await a.plan(["Lead step"]);
  const ticket = `delegates-test#${await issue("Outside ticket")}`;
  await a.delegates.apply(a.started("old", `Fix ${ticket}`));
  await a.delegates.apply({ type: "ranTool", id: "old" });
  await succeed(a, ticket);
  await a.delegates.apply({ type: "exited", id: "old", outcome: "completed" });
  expect((await show(ticket)).issue.metadata[DELEGATE.subagent]).toBe("new");
});

test("a takeover line that names no open item or ticket refuses the spawn", async () => {
  const a = lead(); await a.plan(["Lead step"]);
  await expect(a.delegates.check([takeover("nonsense")], "bad", undefined)).rejects.toThrow("Kata takeover: nonsense");
});
