import type { NativePhase, NativeStatus } from "../core/native-mirror";

// omp's `todo` call as a delegate's guard reads it: the list the call leaves, for the core's `listRefusal`. The call is read as omp reads it
// (the same inferred op, the same split of a `task` that names several), against the list omp held before it.
type Call = { op?: unknown; task?: unknown; phase?: unknown; items?: unknown; list?: unknown };
const GUARDED: readonly string[] = ["init", "start", "done", "drop", "rm"];
const STATUS: Record<string, NativeStatus> = { start: "in_progress", done: "completed", drop: "abandoned" };

// omp infers a missing `op` (inferTodoOp): a non-empty `list` is init, `items` with a phase is append, and `items` alone is init while omp's list has no phases.
function opOf(call: Call, listed: boolean): string | undefined {
	if (typeof call.op === "string") return call.op;
	if (Array.isArray(call.list) && call.list.length) return "init";
	if (Array.isArray(call.items) && call.items.length) {
		if (typeof call.phase === "string" && call.phase) return "append";
		if (!listed) return "init";
	}
	return undefined;
}

// Whether the guard checks this call at all: init, start, done, drop or rm. Conservative: a call with only `items` and no `phase` counts as init,
// since whether omp's list has phases is known only once the list is read.
export function guardedCall(input: unknown): boolean {
	if (!input || typeof input !== "object") return false;
	const op = opOf(input as Call, false);
	return !!op && GUARDED.includes(op);
}

const texts = (value: unknown): string[] => Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];

// omp's `todo` tool takes a `task` that may name several tasks in one string; the same split it makes (packages/tui/src/tools/todo.ts
// `todoTaskTargets`, omp 19.1.1): a string naming a task verbatim is one target, else the first delimiter whose parts all name a task wins.
const TASK_LIST_DELIMITERS: readonly { pattern: RegExp; partial: boolean }[] = [
	{ pattern: /\r?\n/, partial: true },
	{ pattern: /;/, partial: true },
	{ pattern: /,/, partial: true },
	{ pattern: /\s+/, partial: false },
	{ pattern: /[\s,;]+/, partial: false },
];
const normalizeTaskPart = (part: string) => {
	const trimmed = part.trim();
	return /^(["'`])(.*)\1$/s.exec(trimmed)?.[2].trim() ?? trimmed;
};
export function nativeTargets(known: ReadonlySet<string>, task: string | readonly string[] | undefined): string[] {
	if (task === undefined || task === "") return [];
	return (typeof task === "string" ? [task] : task).flatMap(content => {
		if (known.has(content)) return [content];
		let partial: string[] | undefined;
		for (const delimiter of TASK_LIST_DELIMITERS) {
			const parts = content.split(delimiter.pattern).map(normalizeTaskPart).filter(part => part.length > 0);
			const named = parts.filter(part => known.has(part)).length;
			if (named > 0 && named === parts.length) return parts;
			if (!partial && delimiter.partial && named > 0 && parts.length > 1) partial = parts;
		}
		return partial ?? [content];
	});
}

// The op the call is and the lists it changes between, or undefined when there is nothing to check: an op the guard leaves to omp, or no list at all.
// `plan`: the open tasks of the Kata plan. One that omp's list lacks can still be named: it joins the lists before (`previous`) and after the call, so a finish of it is checked against Kata.
export function nativeChange(list: NativePhase[], plan: readonly string[], input: unknown): { op: string; previous: NativePhase[]; next: NativePhase[] } | undefined {
	if (!input || typeof input !== "object") return undefined;
	const call = input as Call;
	const op = opOf(call, list.length > 0);
	if (!op || !GUARDED.includes(op)) return undefined;
	const held = list.flatMap(phase => phase.tasks.map(task => ({ ...task, phase: phase.name })));
	if (op === "init") {
		// No list and no items is no plan: omp refuses it itself. An empty list leaves every open task out.
		if (!Array.isArray(call.list) && !Array.isArray(call.items)) return undefined;
		const named = Array.isArray(call.list) && call.list.length ? call.list.flatMap((phase: unknown) => phase && typeof phase === "object" && "items" in phase ? texts(phase.items) : []) : texts(call.items);
		const was = new Map(held.map(task => [task.content, task.status] as const));
		return { op, previous: list, next: [{ name: "Tasks", tasks: named.map(content => ({ content, status: was.get(content) ?? "pending" })) }] };
	}
	const outside = plan.filter(content => !held.some(task => task.content === content));
	let targets = nativeTargets(new Set([...held.map(task => task.content), ...outside]), call.task as string | string[] | undefined);
	if (op !== "start" && !targets.length) targets = texts(call.items);
	// A `{phase}` target names omp's phase.
	if (op !== "start" && !targets.length && typeof call.phase === "string") targets = held.filter(task => task.phase === call.phase).map(task => task.content);
	const status = STATUS[op];
	// Kata's own tasks the call names, listed pending before it and with the op's status after it.
	const named = outside.filter(content => targets.includes(content));
	const extra = (to: NativeStatus | undefined): NativePhase[] => named.length && to ? [{ name: "Plan", tasks: named.map(content => ({ content, status: to })) }] : [];
	return {
		op,
		previous: [...list, ...extra("pending")],
		next: [...list.map(phase => ({
			name: phase.name,
			tasks: phase.tasks.flatMap(task => !targets.includes(task.content) ? [task] : status ? [{ ...task, status }] : []),
		})), ...extra(status)],
	};
}

// The ops whose `task` or `items` name items of the list.
const NAMING: readonly string[] = ["start", "done", "drop", "rm"];
/**
 * The call with each Kata ref it names an item by (`proj#ab12`, `#ab12`, `ab12`, or the plan's `<text> (<ref>)`) put as the item's text, which is all omp's tool knows; undefined when
 * nothing changes. `refs`: each item's ref by its text. A ref several items share (a ticket's) names none of them.
 */
export function byText(input: unknown, refs: ReadonlyMap<string, string | undefined>): Record<string, unknown> | undefined {
	if (!input || typeof input !== "object" || !NAMING.includes(String((input as Call).op))) return undefined;
	const call = input as Call, texts = new Map<string, string | null>();
	const add = (name: string, content: string) => texts.set(name, texts.has(name) && texts.get(name) !== content ? null : content);
	for (const [content, ref] of refs) {
		if (!ref) continue;
		const id = ref.slice(ref.lastIndexOf("#") + 1);
		for (const name of [ref, `#${id}`, id]) add(name.toLowerCase(), content);
		add(`${content} (${ref})`, content);
	}
	const textOf = (name: string): string | undefined => refs.has(name) ? undefined : texts.get(name) ?? texts.get(name.trim().replace(/^(["'`])(.*)\1$/, "$2").toLowerCase()) ?? undefined;
	let found = false;
	const named = (value: unknown): unknown => {
		if (Array.isArray(value)) return value.flatMap(named);
		if (typeof value !== "string") return value;
		const one = textOf(value);
		if (one !== undefined) { found = true; return one; }
		// Several refs in one text, as omp reads several items in it.
		const parts = refs.has(value) ? [] : value.split(/[\s,;]+/).filter(Boolean), all = parts.map(textOf);
		if (parts.length < 2 || all.includes(undefined)) return value;
		found = true;
		return all;
	};
	const task = named(call.task), items = named(call.items);
	return found ? { ...call, ...(call.task === undefined ? {} : { task }), ...(call.items === undefined ? {} : { items }) } : undefined;
}

/**
 * omp's answer to a todo call without the list it repeats in it: the plan the model holds has the items. omp draws its list from the result's `details`, which stay as they are.
 * An answer of another form is left as it is.
 */
export function shortList(content: any[], phases: readonly NativePhase[]): any[] {
	const at = content.findIndex(part => part?.type === "text" && /^Remaining items(:| \()/.test(part.text));
	const tasks = phases.flatMap(phase => phase.tasks);
	if (at < 0 || !tasks.length) return content;
	const open = tasks.filter(task => task.status === "pending" || task.status === "in_progress"), active = open.find(task => task.status === "in_progress");
	const name = active && (active.content.length > 90 ? `${active.content.slice(0, 90).trimEnd()}…` : active.content);
	const text = `Todo list saved: ${tasks.length - open.length}/${tasks.length} done, ${open.length} open.${name ? ` In progress: ${name}` : ""}`;
	return content.map((part, i) => i === at ? { ...part, text } : part);
}
