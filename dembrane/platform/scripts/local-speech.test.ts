import { expect, test } from "bun:test";
import local from "../packages/config/environments/local-ai/local";
import { schema } from "../packages/config/src";
import { load } from "../packages/config/src/load";
import { createModels, modelsConfigOf } from "../packages/llm/src";

test("local mode sends Whisper one request at a time, a live recording first", async () => {
  const { llm } = load({ llm: schema.llm }, local, { LLM_API_KEY: "local" }).values;
  const cfg = modelsConfigOf(llm);
  if (!cfg.openaiCompatible) throw new Error("local mode runs on an OpenAI-style server");
  let now = 0;
  let most = 0;
  const answer = async () => {
    most = Math.max(most, ++now);
    await Bun.sleep(5);
    now--;
    return Response.json({ text: "hello" });
  };
  const models = createModels({
    ...cfg,
    openaiCompatible: {
      ...cfg.openaiCompatible,
      baseUrl: "http://local-speech.test/v1",
      fetch: answer as unknown as typeof fetch,
    },
  });
  const done: string[] = [];
  const send = async (priority: "upload" | "live") => {
    await models.speechToText?.transcribe(new Uint8Array(8), { priority, seconds: 60 });
    done.push(priority);
  };
  await Promise.all([send("upload"), send("upload"), send("upload"), send("live")]);
  expect(most).toBe(1);
  expect(done).toEqual(["upload", "live", "upload", "upload"]);
});
