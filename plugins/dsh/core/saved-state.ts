// Generated from core/saved-state.ts; edit there.
// The format of what the core saves for a session: its snapshot, the entry per finished delegate and the plan-parent binding. A host that keeps a
// session's entries itself reads and filters them only through this module.
import { FINAL, owesWork, type SavedDelegate } from "./delegate-record";
import type { SavedEntry } from "./host-types";
import type { SavedLeadNotices } from "./lead-notices";
import type { Plan, Task } from "./model";
import { isRecord, OPEN } from "./status";
import { changed, changeOf, type Change } from "./value-change";
import type { SavedNative } from "./native-mirror";
import type { SavedParent } from "./plan-parent";
import type { SettlementSnapshot } from "./settlement";

// The name of an entry a host saves for the core under `namespace`: `io.kata.<namespace>.<kind>`.
export const entryName = (namespace: string, kind: string) => `io.kata.${namespace}.${kind}`;
// The session entry the core saves its state in: appended after each change, and the session's latest is read at the next bind.
export const snapshotEntry = (namespace: string) => entryName(namespace, "state");
export type Snapshot = SettlementSnapshot & { version: number; sessionId: string; ownSessions?: string[]; plan: Plan; delegates?: SavedDelegate[]; named?: Task[]; deletedParent?: string; planned?: true; lead?: SavedLeadNotices; verdicts?: number; unqualified?: { ref: string; workspace: string; tries?: number; hinted?: true; ttl?: true }[]; hinted?: string[]; linkNotes?: string[]; native?: SavedNative; teammate?: string; inboxName?: string; moved?: string; names?: string[]; swept?: string[] };
// How many project names a session saves: the latest ones.
const SAVED_NAMES = 100;
const SNAPSHOT_VERSION = 1;
// The same entry holding only what changed since the snapshot of the entry `base`, itself a whole one or a change (see `snapshotLog`). A plugin from before it skips it.
type SnapshotChange = { version: number; sessionId: string; base: string; change: Change };
const CHANGE_VERSION = 2;
type SnapshotParts = { sessionId: string; ownSessions: readonly string[]; plan: Plan; named: readonly Task[]; deletedParent?: string; planned?: boolean; settlement: SettlementSnapshot; delegates: readonly SavedDelegate[]; lead: SavedLeadNotices; verdicts?: number; unqualified?: readonly { ref: string; workspace: string; tries?: number; hinted?: true; ttl?: true }[]; hinted?: readonly string[]; linkNotes?: readonly string[]; native?: Snapshot["native"]; teammate?: string; inboxName?: string; moved?: string; names?: readonly string[]; listed?: ReadonlySet<string>; swept?: readonly string[] };
// A web URL names the daemon's per-run address, so a saved task keeps none: the next read supplies it. A finished item's checklist is shown nowhere.
const saved = ({ url: _url, steps, ...task }: Task): Task => steps && OPEN.has(task.status) ? { ...task, steps } : task;
export function encodeSnapshot({ sessionId, ownSessions, plan, named, deletedParent, planned, settlement, delegates, lead, verdicts, unqualified, hinted, linkNotes, native, teammate, inboxName, moved, names, listed, swept }: SnapshotParts): Snapshot {
	// The cap cuts from the start: the names Kata no longer lists, which only the saved list can tell, go last.
	const kept = names && [...names].sort((a, b) => Number(!listed?.has(a)) - Number(!listed?.has(b))).slice(-SAVED_NAMES);
	return { version: SNAPSHOT_VERSION, sessionId, ...(ownSessions.length ? { ownSessions: [...ownSessions] } : {}),
		plan: structuredClone({ ...plan, tasks: plan.tasks.filter(t => !t.ticket).map(saved) }), ...settlement,
		...(delegates.length ? { delegates: structuredClone(delegates) as SavedDelegate[] } : {}),
		...(named.length ? { named: structuredClone(named.map(saved)) as Task[] } : {}), ...(deletedParent ? { deletedParent } : {}), ...(planned ? { planned: true as const } : {}),
		...(lead.notices || lead.told ? { lead } : {}), ...(verdicts !== undefined ? { verdicts } : {}), ...(unqualified?.length ? { unqualified: structuredClone([...unqualified]) } : {}), ...(hinted?.length ? { hinted: [...hinted] } : {}), ...(linkNotes?.length ? { linkNotes: [...linkNotes] } : {}), ...(native ? { native } : {}), ...(teammate ? { teammate } : {}), ...(inboxName ? { inboxName } : {}), ...(moved ? { moved } : {}), ...(kept?.length ? { names: kept } : {}), ...(swept?.length ? { swept: [...swept] } : {}) };
}
export function decodeSnapshot(snapshot: Snapshot | undefined) {
	return {
		lineage: Array.isArray(snapshot?.ownSessions) ? snapshot.ownSessions.filter((o: unknown): o is string => typeof o === "string" && !!o) : [],
		named: structuredClone(snapshot?.named ?? []),
		deletedParent: typeof snapshot?.deletedParent === "string" ? snapshot.deletedParent : undefined,
		planned: snapshot?.planned === true,
		teammate: typeof snapshot?.teammate === "string" && snapshot.teammate ? snapshot.teammate : undefined,
		inboxName: typeof snapshot?.inboxName === "string" && snapshot.inboxName ? snapshot.inboxName : undefined,
		lead: snapshot?.lead,
		moved: typeof snapshot?.moved === "string" ? snapshot.moved : undefined,
		verdicts: typeof snapshot?.verdicts === "number" ? snapshot.verdicts : undefined,
		swept: Array.isArray(snapshot?.swept) ? snapshot.swept.filter((s: unknown): s is string => typeof s === "string") : undefined,
		unqualified: Array.isArray(snapshot?.unqualified) ? snapshot.unqualified.filter(u => typeof u?.ref === "string" && typeof u?.workspace === "string").map(u => ({ ref: u.ref, workspace: u.workspace, ...(typeof u.tries === "number" ? { tries: u.tries } : {}), ...(u.hinted ? { hinted: true as const } : {}), ...(u.ttl ? { ttl: true as const } : {}) })) : [],
		hinted: Array.isArray(snapshot?.hinted) ? snapshot.hinted.filter((h: unknown): h is string => typeof h === "string" && !!h) : [],
		names: Array.isArray(snapshot?.names) ? snapshot.names.filter((n: unknown): n is string => typeof n === "string" && !!n) : [],
		linkNotes: Array.isArray(snapshot?.linkNotes) ? snapshot.linkNotes.filter((n: unknown): n is string => typeof n === "string") : [],
		localPlan: snapshot?.plan?.local ? structuredClone(snapshot.plan) : undefined,
		parent: snapshot?.plan?.parent ? { ...snapshot.plan, parent: snapshot.plan.parent } : undefined,
	};
}
// Whether a saved session left work a later instance must finish: a pending close (a task's or a ticket's), an unfinished
// delegate or a finished one with an answer still to be sent. The automatic parent's close is not counted: a session owes it only once it ends (see session.end).
export function owes(snapshot: Partial<Snapshot> | undefined): boolean {
	return !!(snapshot?.retries?.length || snapshot?.pendingCloses?.length || snapshot?.delegates?.some(d => !FINAL.has(d.state) || owesWork(d)));
}
export const withEntry = (entries: readonly SavedEntry[], customType: string, data: unknown): SavedEntry[] =>
	[...entries.filter(entry => entry.customType !== customType), { type: "custom", customType, data: structuredClone(data) }];

// The entry a lead saves a finished delegate's record in, one type per delegate so a host log that keeps the latest entry of each type keeps one per delegate.
// Written when the record changes; `record` is absent once it is no longer saved.
export const finishedEntry = (namespace: string, id: string) => `${entryName(namespace, "finished")}.${id}`;
const isFinishedEntry = (namespace: string, type: string) => type.startsWith(`${entryName(namespace, "finished")}.`);
type FinishedData = { version: number; sessionId: string; id: string; record?: SavedDelegate };
const FINISHED_VERSION = 1;
export const encodeFinished = (sessionId: string, id: string, record?: SavedDelegate): FinishedData => ({ version: FINISHED_VERSION, sessionId, id, ...(record ? { record: structuredClone(record) } : {}) });
function finishedEntries(entries: readonly unknown[], namespace: string, session: string): Map<string, { at: number; record?: SavedDelegate }> {
	const found = new Map<string, { at: number; record?: SavedDelegate }>();
	entries.forEach((entry, at) => {
		const { type, customType, data } = (entry ?? {}) as { type?: string; customType?: string; data?: FinishedData };
		if (type !== "custom" || typeof customType !== "string" || !isFinishedEntry(namespace, customType)) return;
		if (data?.version === FINISHED_VERSION && data.sessionId === session && typeof data.id === "string") found.set(data.id, { at, record: isRecord(data.record) ? data.record : undefined });
	});
	return found;
}
// The delegates a lead saved: `snapshot`'s (its latest snapshot among `entries`), each replaced by the delegate's finished entry when that
// is newer, and the finished records the snapshot does not hold.
export function savedDelegates(entries: readonly unknown[], namespace: string, session: string, snapshot: Snapshot | undefined): SavedDelegate[] {
	const source = snapshot && (rebuiltFrom.get(snapshot) ?? snapshot);
	const finished = finishedEntries(entries, namespace, session), at = source ? entries.findIndex(entry => (entry as { data?: unknown } | undefined)?.data === source) : -1;
	const kept = (Array.isArray(snapshot?.delegates) ? snapshot.delegates : []).filter(r => !((finished.get(r.id)?.at ?? -1) > at));
	const held = new Set(kept.map(r => r.id));
	return [...kept, ...[...finished].flatMap(([id, e]) => e.record && !held.has(id) ? [e.record] : [])];
}
// What the lead's finished entries among `entries` hold, by delegate: the encoding the next save compares a record with.
export const finishedWritten = (entries: readonly unknown[], namespace: string, session: string | undefined): Map<string, string> =>
	new Map(session ? [...finishedEntries(entries, namespace, session)].flatMap(([id, e]) => e.record ? [[id, JSON.stringify(e.record)] as const] : []) : []);
type StateEntry = { id?: unknown; type?: string; customType?: string; data?: Snapshot | SnapshotChange };
// The saved change a rebuilt snapshot was read from: its place among the entries is that entry's.
const rebuiltFrom = new WeakMap<Snapshot, SnapshotChange>();
// The snapshot the entry at `from` holds: its own, or its change made on its base's. `known` keeps what was rebuilt, by entry id. Undefined when it
// cannot be read: another version, a base that is not among the entries before it, or a change that does not fit it.
function snapshotAt(entries: readonly unknown[], from: number, namespace: string, known: Map<unknown, Snapshot>): Snapshot | undefined {
	const changes: { id: unknown; data: SnapshotChange }[] = [];
	let whole: Snapshot | undefined, wanted: string | undefined;
	for (let at = from; at >= 0 && !whole; at--) {
		const entry = entries[at] as StateEntry | undefined;
		if (wanted !== undefined && entry?.id !== wanted) continue;
		if (entry?.type !== "custom" || entry.customType !== snapshotEntry(namespace)) return undefined;
		whole = known.get(entry.id);
		if (whole) break;
		if (entry.data?.version === SNAPSHOT_VERSION) whole = entry.data as Snapshot;
		else if (entry.data?.version === CHANGE_VERSION) {
			const data = entry.data as SnapshotChange;
			changes.push({ id: entry.id, data });
			wanted = data.base;
		} else return undefined;
	}
	for (const { id, data } of changes.reverse()) {
		if (!whole) return undefined;
		try { whole = changed(whole, data.change) as Snapshot; } catch { return undefined; }
		rebuiltFrom.set(whole, data);
		known.set(id, whole);
	}
	return whole;
}
// The latest snapshot of `namespace` among `entries` that the core can read, written by `session` when one is named, and accepted by
// `accept`. Hosts that keep one session's entries name no session.
export function savedSnapshot(entries: readonly unknown[] | undefined, namespace: string, session?: string, accept: (data: Snapshot) => boolean = () => true): Snapshot | undefined {
	const known = new Map<unknown, Snapshot>();
	for (let at = (entries?.length ?? 0) - 1; at >= 0; at--) {
		const entry = entries![at] as StateEntry | undefined;
		if (entry?.type !== "custom" || entry.customType !== snapshotEntry(namespace) || session !== undefined && entry.data?.sessionId !== session) continue;
		const snapshot = snapshotAt(entries!, at, namespace, known);
		if (snapshot && accept(snapshot)) return snapshot;
	}
}
// `append` for a host whose log keeps every entry, on disk and in memory: with a whole snapshot at each change that log grows by the size of the
// plan each time. A snapshot goes in as its change from the last one this log wrote, while that one is on the branch and the changes since the last
// whole one take less than a whole one does; so the whole ones after the first take no more than the changes between them.
// `branch`: the session's current branch, whose last entry is the one just appended.
export function snapshotLog(namespace: string, append: (type: string, data: unknown) => void, branch: () => readonly unknown[] | undefined): (type: string, data: unknown) => void {
	let last: { id: string; snapshot: unknown; behind: number } | undefined;
	return (type, data) => {
		if (type !== snapshotEntry(namespace)) { append(type, data); return; }
		// A copy: the log and `last` hold it, and the state it was made from goes on changing.
		const text = JSON.stringify(data), snapshot: Snapshot = JSON.parse(text);
		let entry: Snapshot | SnapshotChange = snapshot, behind = 0;
		const base = last;
		if (base && branch()?.some(saved => (saved as StateEntry | undefined)?.id === base.id)) {
			const change: SnapshotChange = { version: CHANGE_VERSION, sessionId: snapshot.sessionId, base: base.id, change: changeOf(base.snapshot, snapshot) ?? { fields: {} } };
			const size = base.behind + JSON.stringify(change).length;
			if (size < text.length) { entry = change; behind = size; }
		}
		append(type, entry);
		const saved = branch()?.at(-1) as StateEntry | undefined;
		last = saved?.data === entry && typeof saved.id === "string" ? { id: saved.id, snapshot, behind } : undefined;
	};
}

// The entries the core writes for one session: its snapshot and a finished delegate's. The parent binding is not one: it names its owner,
// which a fork's is its source, not the session that wrote it.
export const isCoreEntry = (namespace: string, type: string): boolean => type === snapshotEntry(namespace) || isFinishedEntry(namespace, type);
export const entrySession = (data: unknown): string | undefined => isRecord(data) && typeof data.sessionId === "string" ? data.sessionId : undefined;
// What a host kept for a session while another was live (see `CoreHost.leftBehind`): records that replace the saved ones by id, and `done`, the ids of the records of that session that have nothing left to save (changed there or not, a settled record with nothing to resume, or one whose saved form is empty): they are dropped from the saved ones.
export type LeftBehind = { records: readonly SavedDelegate[]; done: readonly string[] };
export function withLeftBehind(saved: SavedDelegate[], left: LeftBehind | undefined): SavedDelegate[] {
	if (!left) return saved;
	const replaced = new Set([...left.records.map(r => r.id), ...left.done]);
	return [...saved.filter(r => !replaced.has(r.id)), ...left.records];
}
// Whether the core can read an entry a host saved: any other entry is the host's own, and a core entry is readable at the version this core writes.
export function readable(namespace: string, entry: SavedEntry): boolean {
	if (isFinishedEntry(namespace, entry.customType)) return (entry.data as { version?: unknown } | undefined)?.version === FINISHED_VERSION;
	return entry.customType !== snapshotEntry(namespace) || savedSnapshot([entry], namespace) !== undefined;
}

// The entry that names the plan parent: written when it is set or rehomed, and as `parent: null` once a person deleted it, so
// that a resumed or forked session does not look for it again.
export type ParentEntry = Omit<SavedParent, "parent"> & { parent: string | null };
export const parentEntry = (namespace: string) => entryName(namespace, "parent");
export function savedParent(branch: readonly any[], namespace: string, owner: string | undefined, from: SavedParent | undefined): SavedParent | undefined {
	let stored = from;
	for (const entry of branch) {
		if (entry?.type !== "custom" || entry.customType !== parentEntry(namespace)) continue;
		const data: ParentEntry | undefined = entry.data;
		if (data?.sessionId && data.sessionId !== owner) continue;
		if (typeof data?.parent === "string") stored = { ...data, parent: data.parent };
		else if (data?.parent === null) stored = undefined;
	}
	return stored;
}
// Whether a host keeps what an ended session saved: the core owes work (`owing` also counts an automatic parent's close the snapshot lacks),
// the snapshot says work is owed, or the plan still has open tasks, whatever holds it.
export const holdsWork = (snapshot: Partial<Snapshot> | undefined, owing = false): boolean =>
	owing || owes(snapshot) || [...(snapshot?.plan?.tasks ?? []), ...(snapshot?.named ?? [])].some(task => OPEN.has(task.status));

// What a session that may come back needs even with nothing open or owed: a parent somebody named, and the finished items a list sent again repeats.
export const resumesWork = (snapshot: Partial<Snapshot> | undefined): boolean =>
	(!!snapshot?.plan?.parent && !snapshot.plan.auto) || [...(snapshot?.plan?.tasks ?? []), ...(snapshot?.named ?? [])].some(task => !OPEN.has(task.status));

// The snapshot of the session whose entries `branch` holds. A fork (`source`: told by the host, and only for a lead) with none of its own takes the newest one on the branch:
// a fork of a fork holds the entries of an earlier ancestor, not of its direct source.
// `accept`: which snapshots count (see `onBranch`).
export function branchSnapshot(branch: readonly unknown[], namespace: string, id: string | undefined, fork: { lead: boolean; source(): string | undefined }, accept: (data: Snapshot) => boolean = () => true): { snapshot?: Snapshot; source?: string } {
	const own = id ? savedSnapshot(branch, namespace, id, accept) : undefined;
	if (own || !id || !fork.lead) return { snapshot: own };
	const source = fork.source();
	return { snapshot: source ? savedSnapshot(branch, namespace, undefined, accept) : undefined, source };
}
// A native host's snapshot belongs to the branch its mirror memory was made on: it counts only while that branch's last entry is still on `branch`.
export const onBranch = (branch: readonly any[]) => (data: Snapshot) => data.native?.leaf === undefined || branch.some(entry => entry?.id === data.native!.leaf);
