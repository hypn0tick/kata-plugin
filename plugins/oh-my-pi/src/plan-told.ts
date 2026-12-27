// What the model has read of the plan, kept in the session's own entries: a prompt's hidden message says in its `details` what it told, and a todo result has
// an entry beside it. Each saves its change from the reading before it, so what was read is known for every point of every branch without a second copy of the text.

import { movedItems, type PlanOutline, type PlanRead } from "../core/plan-outline";
import { changed, changeOf, type Change } from "../core/value-change";
import { isRecord } from "../core/status";

export const PROMPT_MESSAGE = "kata-prompt";
export const PLAN_CLEARED = "The current Kata plan has been cleared; earlier plan messages no longer apply.";

// `since`: the characters told since the last whole plan. `read`: what the model has read; or `base`, the entry of the reading before, and `change`, what this one made of it.
type PlanMark = { since: number } & ({ read: PlanRead } | { base: string; change?: Change });
// "" once the plan was cleared. An earlier plugin saved the text itself.
export type SavedPlan = PlanMark | "";
export type Telling = { text: string; whole: boolean; saved: SavedPlan };
type Entry = { id?: unknown; type?: string; customType?: string; details?: unknown; data?: unknown; message?: { role?: string; toolCallId?: unknown } };

const savedIn = (entry: Entry | undefined): unknown => {
	if (entry?.customType !== PROMPT_MESSAGE) return undefined;
	const holder = entry.type === "custom_message" ? entry.details : entry.type === "custom" ? entry.data : undefined;
	return isRecord(holder) ? holder.plan : undefined;
};
const isMark = (saved: unknown): saved is PlanMark => isRecord(saved) && typeof saved.since === "number";
const isRead = (value: unknown): value is PlanRead => isRecord(value) && typeof value.owner === "string" && Array.isArray(value.phases);

// The reading saved in the entry at `from`; undefined when it cannot be read (its base is not on the branch, a change that does not fit).
function readAt(branch: readonly Entry[], from: number): PlanRead | undefined {
	const changes: (Change | undefined)[] = [];
	for (let at = from, wanted: string | undefined; at >= 0; at--) {
		const entry = branch[at];
		if (wanted !== undefined && entry?.id !== wanted) continue;
		const saved = savedIn(entry);
		if (!isMark(saved)) return undefined;
		if ("base" in saved) { changes.push(saved.change); wanted = saved.base; continue; }
		try {
			const read = changes.reduceRight<unknown>((value, change) => change ? changed(value, change) : value, saved.read);
			return isRead(read) ? read : undefined;
		} catch { return undefined; }
	}
	return undefined;
}

// What the model holds of the plan at the end of `branch`. Only what was committed counts: omp can retry or discard a prompt's message and a tool's result, and
// /tree changes the branch. `any`: it was told a plan (that is not cleared since); `read` is missing when that is not known or a compaction or /clear took it.
// `said`: the items an answer named that is not on the branch (a sibling call's, still to be committed), which this telling must name as they are now.
function held(branch: readonly Entry[]): { any: boolean; read?: PlanRead; since: number; base?: string; said?: Set<string> } {
	const results = new Set<unknown>(), loose: number[] = [];
	let lost = false;
	for (let at = branch.length - 1; at >= 0; at--) {
		const entry = branch[at]!;
		if (entry.type === "message" && entry.message?.role === "toolResult") results.add(entry.message.toolCallId);
		if (entry.type === "compaction" || entry.type === "reset_boundary") lost = true;
		const saved = savedIn(entry);
		if (saved === undefined) continue;
		if (entry.type === "custom" && !results.has(isRecord(entry.data) ? entry.data.toolCallId : undefined)) { loose.push(at); continue; }
		if (saved === "" || lost || !isMark(saved)) return { any: saved !== "", since: 0 };
		const read = readAt(branch, at);
		if (!read) return { any: true, since: 0 };
		const said = new Set(loose.flatMap(place => { const other = readAt(branch, place); return other ? [...movedItems(read, other)] : []; }));
		return { any: true, read, since: saved.since, base: typeof entry.id === "string" ? entry.id : undefined, said };
	}
	return { any: false, since: 0 };
}

/** What to tell of `plan` ("" : there is none) to the model at the end of `branch`; undefined when it holds it already. */
export function planTelling(branch: readonly Entry[], plan: PlanOutline | ""): Telling | undefined {
	const has = held(branch);
	if (plan === "") return has.any ? { text: PLAN_CLEARED, whole: false, saved: "" } : undefined;
	if (has.read) {
		const text = plan.changes(has.read, has.said);
		if (!text) return undefined;
		const since = has.since + text.length, read = plan.read(has.read);
		if (since < plan.text.length) return { text, whole: false, saved: has.base ? { since, base: has.base, change: changeOf(has.read, read) } : { since, read } };
	}
	return { text: plan.text, whole: true, saved: { since: 0, read: plan.read() } };
}

/** Whether the model holds the plan, up to what a telling since would add. */
export const holdsPlan = (branch: readonly Entry[]): boolean => held(branch).read !== undefined;
