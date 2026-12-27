// Generated from core/plan-outline.ts; edit there.
// A plan as a host tells it that keeps what the model has read of it (omp): the open items with a count of the closed ones, and after that only what
// changed. What was read is kept as a digest per item, small enough to save beside each message, so the text itself is never kept twice.
import { digest, type Plan, type Task } from "./model";
import { OPEN } from "./status";
import { listedName, phasesOf, planCount, planOwner, planRow, planWithoutTasks, stepRows, type ToolWording } from "./wording";

// `items`: the open items in their order, each as `<key> <digest of its text><digest of the rest of its line>`. `owner`: whose plan it is.
// `unread`: the line that said Kata could not give the plan; the items are then those read before it.
export type PlanRead = { owner: string; unread?: string; phases: { name: string; items: string[] }[] };
export type PlanOutline = {
	/** The whole telling: every open item. */
	readonly text: string;
	/** What the model has read once it read `text`, or the changes since `from`. */
	read(from?: PlanRead): PlanRead;
	/** What changed since `from`, or undefined when nothing did. `said`: items to name even if they stand as in `from` (an answer that may not have reached the model said otherwise). */
	changes(from: PlanRead, said?: ReadonlySet<string>): string | undefined;
};

const PART = 8;
const part = (text: string) => digest(text).slice(0, PART);
const itemOf = (item: string) => { const [key = "", marks = ""] = item.split(" "); return { key, text: marks.slice(0, PART), rest: marks.slice(PART) }; };
// A ticket may have several items, and a local plan's tasks have no issue yet; `refOf` is what a line can call an item that is gone.
const keyOf = (t: Task) => t.ticket ? `${t.ticket}|${part(t.content)}` : t.ref;
const refOf = (key: string) => key.includes("#") ? key.split("|")[0]! : undefined;

// An item the model already has the text of is named by its ref and the start of the text.
const KNOWN_TEXT = 90;
const known = (t: Task) => listedName(t.content.length > KNOWN_TEXT ? { ...t, content: `${t.content.slice(0, KNOWN_TEXT).trimEnd()}…` } : t);

const HEAD = "Current plan (refs in parentheses):";
const HOW = "Open items only ([/] in progress, [!] blocked); the counts include closed ones: `kata show <ref>` shows one, the todo tool's `view` lists all. From here on only changes are told. A todo call takes an item's ref in place of its text.";
const CHANGES = "What changed in the current plan since you last read it ([x] done, [~] dropped); all else stands. A text you know is cut short: its ref names it.";

/** The keys of the items that differ between two readings. */
export function movedItems(a: PlanRead, b: PlanRead): Set<string> {
	const lines = (read: PlanRead) => new Map(read.phases.flatMap(phase => phase.items.map(item => [itemOf(item).key, `${phase.name}\n${item}`] as const)));
	const was = lines(a), is = lines(b);
	return new Set([...was.keys(), ...is.keys()].filter(key => was.get(key) !== is.get(key)));
}

export function planOutline(plan: Plan, wording: ToolWording, delegation: (task: Task) => string, isDelegated: (task: Task) => boolean, order: readonly string[] = []): PlanOutline {
	const owner = planOwner(plan), without = planWithoutTasks(plan, wording);
	const unread = plan.error ? without : undefined;
	const listedTickets = new Set<string>();
	const phases = (unread ? [] : phasesOf(plan.tasks, order)).map(({ name, tasks }) => ({
		name, head: `${name} (${planCount(tasks, isDelegated)})`,
		// An item parked on its PR's merge is open: its line says what it waits for.
		open: tasks.filter(t => OPEN.has(t.status)).map(t => {
			const key = keyOf(t), under = stepRows(t, plan, isDelegated, listedTickets);
			const row = (name?: string) => [planRow(t, delegation, name), ...under].join("\n");
			return { key, line: row(), short: row(known(t)), item: `${key} ${part(t.content)}${part(row(""))}` };
		}),
		closed: tasks.filter(t => !OPEN.has(t.status)).map(t => ({ key: keyOf(t), short: planRow(t, delegation, known(t)) })),
	}));
	const head = without ?? `${owner}: ${planCount(plan.tasks, isDelegated)}`;
	const rows = phases.flatMap(phase => [phase.open.length ? `${phase.head}:` : phase.head, ...phase.open.map(item => `  ${item.line}`)]);
	return {
		text: [HEAD, ...(without ? [] : [HOW]), head, ...rows].join("\n"),
		read: from => unread ? { owner, phases: [], ...from, unread } : { owner, phases: phases.filter(phase => phase.open.length).map(({ name, open }) => ({ name, items: open.map(({ item }) => item) })) },
		changes(from, said = new Set()) {
			if (unread) return unread === from.unread ? undefined : unread;
			const was = new Map(from.phases.flatMap(phase => phase.items.map(item => { const { key, ...digests } = itemOf(item); return [key, { ...digests, phase: phase.name }] as const; })));
			const lines: string[] = [], here = new Set<string>(), named = new Set<string>();
			for (const phase of phases) {
				const changed: string[] = [];
				for (const { key, line, short, item } of phase.open) {
					const before = was.get(key), now = itemOf(item);
					here.add(key);
					if (before && before.text === now.text && before.rest === now.rest && before.phase === phase.name && !said.has(key)) continue;
					changed.push(`  ${before?.text === now.text ? short : line}`);
					named.add(refOf(key) ?? key);
				}
				for (const { key, short } of phase.closed) {
					here.add(key);
					if (!was.has(key) && !said.has(key)) continue;
					changed.push(`  ${short}`);
					named.add(refOf(key) ?? key);
				}
				const stayed = (keys: string[]) => keys.filter(key => was.get(key)?.phase === phase.name && phase.open.some(item => item.key === key));
				const now = stayed(phase.open.map(item => item.key));
				if (now.join() !== stayed(from.phases.find(p => p.name === phase.name)?.items.map(item => itemOf(item).key) ?? []).join()) changed.push(`  New order: ${now.map(key => refOf(key) ?? key).join(", ")}`);
				if (changed.length) lines.push(`${phase.head}:`, ...changed);
			}
			const gone = new Set([...was.keys(), ...said].filter(key => !here.has(key)).map(key => refOf(key) ?? key).filter(ref => !named.has(ref)));
			if (gone.size) lines.push(`Removed from the plan: ${[...gone].join(", ")}`);
			return lines.length || owner !== from.owner || from.unread ? [CHANGES, head, ...lines].join("\n") : undefined;
		},
	};
}
