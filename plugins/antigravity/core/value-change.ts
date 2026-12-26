// Generated from core/value-change.ts; edit there.
// What turned one JSON value into another, as a JSON value of its own, and the second value again from the first and that change.
// Pure; the order of an object's keys is not part of a value.
import { isRecord } from "./status";

// `to`: the whole new value. `fields` and `gone`: an object's changed or added keys, and its removed ones. `items`: the changed items of a list,
// by position. `parts`: a list put together from stretches of the old one (`count` items from `from`) and new items (`put`).
type Part = { from: number; count: number } | { put: unknown[] };
export type Change = { to: unknown } | { fields: Record<string, Change>; gone?: string[] } | { items: Record<string, Change> } | { parts: Part[] };

function partsOf(before: readonly unknown[], after: readonly unknown[]): Part[] {
	const places = new Map(before.map((item, at) => [JSON.stringify(item), at])), parts: Part[] = [];
	for (const item of after) {
		const part = parts.at(-1), next = part && "from" in part ? part.from + part.count : before.length;
		if (part && "from" in part && next < before.length && !changeOf(before[next], item)) { part.count++; continue; }
		const from = places.get(JSON.stringify(item));
		if (from !== undefined) parts.push({ from, count: 1 });
		else if (part && "put" in part) part.put.push(item);
		else parts.push({ put: [item] });
	}
	return parts;
}

/** The change from `before` to `after`, two values as `JSON.parse` gives them; undefined when they are equal. Shares parts of `after`. */
export function changeOf(before: unknown, after: unknown): Change | undefined {
	if (before === after) return undefined;
	if (Array.isArray(before) && Array.isArray(after)) {
		if (before.length !== after.length) return { parts: partsOf(before, after) };
		const items = after.flatMap((item, at) => { const change = changeOf(before[at], item); return change ? [[String(at), change] as const] : []; });
		if (!items.length) return undefined;
		// With most positions changed the items have moved: an item added and another removed.
		return items.length * 2 > after.length ? { parts: partsOf(before, after) } : { items: Object.fromEntries(items) };
	}
	if (isRecord(before) && isRecord(after)) {
		const fields = Object.entries(after).flatMap(([key, value]) => {
			const change: Change | undefined = Object.hasOwn(before, key) ? changeOf(before[key], value) : { to: value };
			return change ? [[key, change] as const] : [];
		});
		const gone = Object.keys(before).filter(key => !Object.hasOwn(after, key));
		// `fromEntries` defines each key, so a key such as `__proto__` stays a key.
		return fields.length || gone.length ? { fields: Object.fromEntries(fields), ...(gone.length ? { gone } : {}) } : undefined;
	}
	return { to: after };
}

/** `before` with `change` made. `before` is left as it is and the result shares what did not change; throws when the change does not fit it. */
export function changed(before: unknown, change: Change): unknown {
	if ("to" in change) return change.to;
	if ("fields" in change) {
		if (!isRecord(before)) throw new TypeError("a change of fields needs an object");
		const next = new Map(Object.entries(before));
		for (const key of change.gone ?? []) next.delete(key);
		for (const [key, part] of Object.entries(change.fields)) next.set(key, changed(next.get(key), part));
		return Object.fromEntries(next);
	}
	if (!Array.isArray(before)) throw new TypeError("a change of items needs a list");
	if ("parts" in change) return change.parts.flatMap(part => {
		if ("put" in part) return part.put;
		if (part.from + part.count > before.length) throw new RangeError("a kept stretch is past the end of the list");
		return before.slice(part.from, part.from + part.count);
	});
	const next = [...before];
	for (const [at, part] of Object.entries(change.items)) {
		if (!(Number(at) < next.length)) throw new RangeError("a changed item is past the end of the list");
		next[Number(at)] = changed(next[Number(at)], part);
	}
	return next;
}
