import { expect, test } from "bun:test";
import fc from "fast-check";
import { changed, changeOf } from "../../core/value-change";

const through = (value: unknown): unknown => JSON.parse(JSON.stringify(value));
// Few keys and items, so that two values often share some.
const { value } = fc.letrec<{ value: unknown }>(tie => ({
  value: fc.oneof({ maxDepth: 4 }, fc.constantFrom<unknown>(null, true, 0, 1, "", "a"), fc.array(tie("value"), { maxLength: 6 }), fc.dictionary(fc.constantFrom("a", "b", "0", "__proto__", "constructor"), tie("value"))),
}));

test("a value is made again from the one before it and the change, saved as JSON, and the one before stays as it was", () => {
  fc.assert(fc.property(value, value, (first, second) => {
    const before = through(first), after = through(second), kept = JSON.stringify(before);
    const change = changeOf(before, after);
    if (change === undefined) { expect(before).toEqual(after); return; }
    expect(changed(before, through(change) as typeof change)).toEqual(after);
    expect(JSON.stringify(before)).toBe(kept);
  }), { seed: 1226, numRuns: 3000 });
});

test("a list that gains an item while others change keeps the rest out of the change", () => {
  const before = Array.from({ length: 500 }, (_, at) => ({ content: `Step ${at}`, status: "pending" }));
  const after = before.map((item, at) => at === 3 ? { ...item, status: "completed" } : item);
  after.splice(250, 0, { content: "New step", status: "pending" });
  const change = changeOf(before, after)!;
  expect(JSON.stringify(change).length).toBeLessThan(300);
  expect(changed(before, change)).toEqual(after);
});

test("a change that does not fit the value it is made on is refused, not half made", () => {
  const change = changeOf({ list: [1, 2, 3] }, { list: [1, 2, 4] })!;
  expect(() => changed({ list: [1] }, change)).toThrow(RangeError);
  expect(() => changed({ list: "text" }, change)).toThrow(TypeError);
  expect(() => changed({ list: [1] }, changeOf({ list: [1, 2, 3] }, { list: [2, 3] })!)).toThrow(RangeError);
});
