import { describe, expect, test } from "bun:test";
import { retranscribeBlock } from "../src/bff/service";

const facts = (f: Partial<Parameters<typeof retranscribeBlock>[0]>) => ({
  total: 0,
  typed: 0,
  audible: 0,
  overLimit: 0,
  ...f,
});

describe("retranscribeBlock", () => {
  test("any audio the merge can use allows it, typed pieces beside it included", () => {
    expect(retranscribeBlock(facts({ total: 3, typed: 2, audible: 1 }))).toBeNull();
  });
  test("a conversation of typed pieces only is typed", () => {
    expect(retranscribeBlock(facts({ total: 7, typed: 7 }))).toBe("typed");
  });
  test("audio the free limit refused is named, even beside typed pieces", () => {
    expect(retranscribeBlock(facts({ total: 2, typed: 1, overLimit: 1 }))).toBe("over_free_limit");
  });
  test("no pieces, or pieces without stored audio, is no audio", () => {
    expect(retranscribeBlock(facts({}))).toBe("no_audio");
    expect(retranscribeBlock(facts({ total: 2 }))).toBe("no_audio");
  });
});
