import { describe, expect, test } from "bun:test";
import { Notebook, ToolError } from "../../src/index.ts";
import { addInput } from "../schemas/fake-schema.ts";

describe("Notebook", () => {
  test("keeps each note under its key, in the order the keys were first written", () => {
    const notebook = new Notebook({ entry: addInput, holds: "one number" });

    expect(notebook.size).toBe(0);
    expect(notebook.list()).toBe("the notebook is empty");
    expect(notebook.write("first", { n: 1 })).toBe('note "first" written; the notebook holds 1');
    expect(notebook.write("second", { n: 2 })).toBe('note "second" written; the notebook holds 2');
    expect(notebook.write("first", { n: 10 })).toBe('note "first" replaced; the notebook holds 2');

    expect(notebook.keys()).toEqual(["first", "second"]);
    expect(notebook.values()).toEqual([{ n: 10 }, { n: 2 }]);
    expect(notebook.get("second")).toEqual({ n: 2 });
    expect(notebook.has("third")).toBe(false);
    expect(notebook.get("third")).toBeUndefined();
    expect(notebook.list()).toBe("first\nsecond");
    expect(notebook.full).toBe(false);
  });

  test("removes a note by its key and refuses a key it does not hold", () => {
    const notebook = new Notebook({ entry: addInput, holds: "one number" });

    notebook.write("first", { n: 1 });

    expect(notebook.remove("first")).toBe('note "first" removed; the notebook holds 0');
    expect(notebook.values()).toEqual([]);
    expect(() => notebook.remove("first")).toThrow(new ToolError('no note has the key "first"'));
  });

  test("with a capacity it is full at that many notes: a new key is refused, a key it has is still replaced", () => {
    const notebook = new Notebook({ entry: addInput, holds: "one number", capacity: 1 });

    notebook.write("verdict", { n: 1 });

    expect(notebook.full).toBe(true);

    expect(() => notebook.write("other", { n: 2 })).toThrow(
      new ToolError("the notebook is full: it holds 1 of 1; write under a key it has, or remove a note first"),
    );

    expect(notebook.write("verdict", { n: 3 })).toBe('note "verdict" replaced; the notebook holds 1');
    expect(notebook.values()).toEqual([{ n: 3 }]);
  });

  test("a label is shown beside each key in the list", () => {
    const notebook = new Notebook({ entry: addInput, holds: "one number", label: (note) => `n is ${note.n}` });

    notebook.write("first", { n: 1 });
    notebook.write("second", { n: 2 });

    expect(notebook.list()).toBe("first: n is 1\nsecond: n is 2");
  });

  test("refuses a capacity that is no whole number from 1 up", () => {
    for (const capacity of [0, -1, 1.5]) {
      expect(() => new Notebook({ entry: addInput, holds: "one number", capacity })).toThrow(
        `a notebook's capacity is a whole number from 1 up, not ${capacity}`,
      );
    }
  });
});
