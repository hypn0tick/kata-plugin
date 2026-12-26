import { expect, test } from "bun:test";
import { encodeFinished, finishedEntry, savedDelegates, savedSnapshot, snapshotEntry, snapshotLog, type Snapshot } from "../../core/saved-state";

type Entry = { id: string; type: "custom"; customType: string; data: unknown };
const STATE = snapshotEntry("omp");
const size = (value: unknown) => JSON.stringify(value).length;
const plain = (value: unknown): any => JSON.parse(JSON.stringify(value));

// A state as the core saves it, of `tasks` tasks; `titles` makes it as large as a long plan's.
const stateOf = (tasks: number, sessionId = "lead"): any => {
  const titles = Array.from({ length: tasks }, (_, at) => `Step ${at}: ${"what is to be done here ".repeat(8)}`);
  return { version: 1, sessionId, plan: { workspace: "/work", parent: "proj#abcd", tasks: titles.map((content, at) => ({ content, status: "pending", ref: `proj#${at}` })) }, retries: [], pendingCloses: [],
    delegates: [], native: { prev: Object.fromEntries(titles.map(title => [title, "pending"])), phase: Object.fromEntries(titles.map(title => [title, "Work"])), order: titles } };
};

// A host whose log keeps every entry, with branches as omp has them: `branch` is what the next entry goes on.
function logged() {
  const log = { entries: [] as Entry[], branch: [] as Entry[] };
  const append = (customType: string, data: unknown) => { const entry: Entry = { id: `e${log.entries.length}`, type: "custom", customType, data }; log.entries.push(entry); log.branch = [...log.branch, entry]; };
  return Object.assign(log, { append, save: snapshotLog("omp", append, () => log.branch) });
}
const states = (entries: Entry[]) => entries.filter(entry => entry.customType === STATE);
const wholes = (entries: Entry[]) => states(entries).filter(entry => (entry.data as Snapshot).version === 1).length;

test("1,000 changes of a long plan write and keep little more than the changes, and every one is read back", () => {
  const log = logged(), state = stateOf(700), whole = size(state);
  for (let at = 0; at < 1000; at++) {
    const task = state.plan.tasks[at % 700];
    task.status = task.status === "pending" ? "completed" : "pending";
    state.native.prev[task.content] = task.status;
    if (at % 50 === 0) {
      const content = `Added ${at}: ${"more to do ".repeat(10)}`;
      state.plan.tasks.splice(at % 600, 0, { content, status: "pending", ref: `proj#n${at}` });
      state.native.prev[content] = "pending"; state.native.phase[content] = "Work"; state.native.order.splice(at % 600, 0, content);
    }
    log.save(STATE, state);
    // The whole state would be 1,000 of these; what is held is the entries themselves, so the log's size bounds both.
    if (at % 97 === 0) expect(savedSnapshot(plain(log.entries), "omp", "lead")).toEqual(plain(state));
  }
  expect(states(log.entries)).toHaveLength(1000);
  expect(whole).toBeGreaterThan(400_000);
  const written = size(log.entries);
  expect(written).toBeLessThan(3 * whole);
  expect(savedSnapshot(log.branch, "omp", "lead")).toEqual(plain(state));
});

test("what the log and its base hold does not follow the state it was made from", () => {
  const log = logged(), state = stateOf(3);
  log.save(STATE, state);
  state.plan.tasks[0].status = "completed";
  expect(savedSnapshot(log.branch, "omp", "lead")!.plan.tasks[0]!.status).toBe("pending");
  log.save(STATE, state);
  state.plan.tasks[0].status = "abandoned";
  expect(savedSnapshot(log.branch, "omp", "lead")!.plan.tasks[0]!.status).toBe("completed");
});

test("a log cut after any entry gives the state saved by that entry, as with whole states", () => {
  const log = logged(), state = stateOf(4), saved: any[] = [];
  for (let at = 0; at < 60; at++) {
    state.plan.tasks[at % 4].status = `status ${at}`;
    if (at === 20) state.deletedParent = "proj#gone";
    if (at === 40) delete state.deletedParent;
    log.save(STATE, state);
    saved.push(plain(state));
  }
  expect(wholes(log.entries)).toBeGreaterThan(1);
  saved.forEach((state, at) => expect(savedSnapshot(log.entries.slice(0, at + 1), "omp", "lead")).toEqual(state));
});

test("a session goes on from a log of whole states, and a new process starts with a whole one", () => {
  const log = logged(), state = stateOf(20);
  for (const status of ["pending", "in_progress"]) { state.plan.tasks[0].status = status; log.append(STATE, plain(state)); }
  expect(savedSnapshot(log.branch, "omp", "lead")).toEqual(plain(state));
  state.plan.tasks[0].status = "completed";
  log.save(STATE, state);
  expect(wholes(log.entries)).toBe(3);
  state.plan.tasks[1].status = "completed";
  log.save(STATE, state);
  expect(wholes(log.entries)).toBe(3);
  expect(savedSnapshot(log.branch, "omp", "lead")).toEqual(plain(state));
});

test("after a move to another branch the state is whole again when its base is not on it, and each branch reads its own", () => {
  const log = logged(), state = stateOf(20);
  log.save(STATE, state);
  const fork = log.branch;
  state.plan.tasks[0].status = "completed";
  log.save(STATE, state);
  const first = log.branch, onFirst = plain(state);
  log.branch = fork;
  expect(savedSnapshot(log.branch, "omp", "lead")!.plan.tasks[0]!.status).toBe("pending");
  state.plan.tasks[0].status = "abandoned";
  log.save(STATE, state);
  expect(wholes(log.entries)).toBe(2);
  expect(savedSnapshot(log.branch, "omp", "lead")).toEqual(plain(state));
  expect(savedSnapshot(first, "omp", "lead")).toEqual(onFirst);
});

test("a fork reads its source's state and writes its own", () => {
  const log = logged(), state = stateOf(20);
  log.save(STATE, state);
  state.plan.tasks[0].status = "completed";
  log.save(STATE, state);
  const source = plain(state);
  state.sessionId = "fork";
  state.plan.tasks[1].status = "completed";
  log.save(STATE, state);
  expect(savedSnapshot(log.branch, "omp", "fork")).toEqual(plain(state));
  expect(savedSnapshot(log.branch, "omp", "lead")).toEqual(source);
});

test("a state whose base is gone or does not fit is passed over for the newest one that can be read", () => {
  const log = logged(), state = stateOf(20);
  log.save(STATE, state);
  const readable = plain(state);
  for (const status of ["in_progress", "completed", "abandoned"]) { state.plan.tasks[19].status = status; log.save(STATE, state); }
  const [first, second, third, last] = plain(log.entries);
  expect(savedSnapshot([first, third, last], "omp", "lead")).toEqual(readable);
  expect(savedSnapshot([second, third, last], "omp", "lead")).toBeUndefined();
  const short = plain(first); short.data.plan.tasks.length = 5;
  expect(savedSnapshot([short, second, third, last], "omp", "lead")).toEqual(short.data);
  // `accept` judges each state as it was saved, newest first.
  expect(savedSnapshot(log.branch, "omp", "lead", data => data.plan.tasks[19]!.status === ("in_progress" as string))!.plan.tasks[19]!.status).toBe("in_progress");
});

test("a finished delegate's entry counts only when it is newer than the state that was read", () => {
  const log = logged(), state = stateOf(20), record = (stateText: string): any => ({ id: "scout", state: stateText });
  log.save(STATE, state);
  log.save(finishedEntry("omp", "scout"), encodeFinished("lead", "scout", record("closed")));
  state.delegates = [record("running")];
  log.save(STATE, state);
  expect(wholes(log.entries)).toBe(1);
  const read = () => savedDelegates(log.branch, "omp", "lead", savedSnapshot(log.branch, "omp", "lead")).map(saved => saved.state as string);
  // It runs again: the state after its entry holds the newer record.
  expect(read()).toEqual(["running"]);
  log.save(finishedEntry("omp", "scout"), encodeFinished("lead", "scout", record("closed")));
  expect(read()).toEqual(["closed"]);
});

test("a host that gives its entries no id, or whose append adds none, keeps whole states", () => {
  const state = stateOf(3), entries: { type: "custom"; customType: string; data: unknown }[] = [];
  const save = snapshotLog("omp", (customType, data) => entries.push({ type: "custom", customType, data }), () => entries);
  const blind: unknown[] = [], saveBlind = snapshotLog("omp", (_type, data) => blind.push(data), () => undefined);
  for (const status of ["in_progress", "completed"]) { state.plan.tasks[0].status = status; save(STATE, state); saveBlind(STATE, state); }
  expect(entries.map(entry => (entry.data as Snapshot).version)).toEqual([1, 1]);
  expect(blind.at(-1)).toEqual(plain(state));
});
