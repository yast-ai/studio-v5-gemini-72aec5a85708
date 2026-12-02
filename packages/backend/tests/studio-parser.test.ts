import { expect, test } from "bun:test";
import { parsePromptToSpec, refineSpec } from "../convex/studio/parser";

test("parses booking prompt with exact capacity and event title", () => {
  const spec = parsePromptToSpec("let 6 neighbors book seats at a Saturday dinner");
  expect(spec.kind).toBe("booking");
  expect(spec.capacity).toBe(6);
  expect(spec.title.toLowerCase()).toContain("saturday dinner");
  expect(spec.itemLabel).toBe("seat");
});

test("parses poll with explicit options", () => {
  const spec = parsePromptToSpec("Vote on book club spot Friday: Elm Cafe, Park Bench, or Library");
  expect(spec.kind).toBe("poll");
  expect(spec.options).toEqual(["Elm Cafe", "Park Bench", "Library"]);
});

test("parses unfamiliar booking event with spelled-out capacity", () => {
  const spec = parsePromptToSpec("Reserve twelve spots for Sunday pottery workshop");
  expect(spec.kind).toBe("booking");
  expect(spec.capacity).toBe(12);
  expect(spec.title.toLowerCase()).toContain("pottery");
});

test("refines capacity, title, and time deterministically", () => {
  const initial = parsePromptToSpec("let 6 neighbors book seats at a Saturday dinner");
  const refined = refineSpec(initial, "Rename to Sunday Porch Supper and change to 10 seats on Sunday evening");
  expect(refined.title).toBe("Sunday Porch Supper");
  expect(refined.capacity).toBe(10);
  expect(refined.when.toLowerCase()).toContain("sunday");
});
