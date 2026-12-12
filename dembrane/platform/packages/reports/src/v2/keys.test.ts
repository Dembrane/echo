import { expect, test } from "bun:test";
import { conversationNodeId, popcornLiveKey, popcornNodeId, textKey } from "./keys";

test("keys are 12 url-safe characters and stable", () => {
  for (const k of [
    popcornNodeId("p", "c", "i"),
    conversationNodeId("p", "c"),
    textKey("Title", null),
  ])
    expect(k).toMatch(/^[A-Za-z0-9_-]{12}$/);
  expect(textKey("A", null)).toBe(textKey("A", ""));
  expect(textKey("A", "b")).not.toBe(textKey("A", "c"));
  expect(conversationNodeId("p", "c")).not.toBe(popcornNodeId("p", "c", "i"));
  expect(popcornLiveKey("x", 2)).toBe("x:2");
});
