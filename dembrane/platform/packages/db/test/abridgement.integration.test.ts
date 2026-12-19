import { expect, test } from "bun:test";
import { newId } from "@dembrane/core";
import {
  connect,
  createDb,
  createTestDatabase,
  readAbridgementSource,
  saveAbridgement,
} from "../src";

const admin = process.env.TEST_DATABASE_ADMIN_URL;
test.skipIf(!admin)(
  "a selection belongs to one source, follows visibility and cannot outlive its conversation",
  async () => {
    const name = `abridgement_${process.pid}_${newId().slice(0, 8)}`;
    const url = await createTestDatabase(admin as string, name);
    const { db, client: sql, close } = createDb({ url, poolMax: 4 });
    const pid = newId(),
      cid = newId(),
      chunk = newId();
    const source = (purpose: "host" | "report" = "host") =>
      readAbridgementSource(db, cid, [pid], purpose);
    try {
      await sql`insert into project (id,name,is_conversation_allowed,anonymize_transcripts) values (${pid},'Public space',true,false)`;
      await sql`insert into conversation (id,project_id) values (${cid},${pid})`;
      expect(await source()).toBeNull();
      await sql`insert into conversation_chunk (id,conversation_id,timestamp,transcript) values (${chunk},${cid},now(),'Shade helps. We need seats. We disagree on how many.')`;
      expect(await readAbridgementSource(db, cid, [newId()], "host")).toBeNull();
      const original = await source();
      if (!original) throw new Error("Missing transcript");
      expect(await saveAbridgement(db, original, [0, 88])).toBeNull();
      const [one, two] = await Promise.all([
        saveAbridgement(db, original, [1, 3]),
        saveAbridgement(db, original, [2]),
      ]);
      expect(one?.id).toBeTruthy();
      expect(one?.id).toBe(two?.id);
      expect((await source("report"))?.outcome?.text).toBe(one?.text);
      await sql`update conversation set landscape_status='pending' where id=${cid}`;
      expect(await source("report")).toBeNull();
      expect((await source())?.outcome?.id).toBe(one?.id);
      await sql`update conversation set landscape_status=null,is_anonymized=true where id=${cid}`;
      expect(await source("report")).toBeNull();
      await sql`update conversation_chunk set transcript='Only this sentence survives.' where id=${chunk}`;
      expect((await source())?.outcome).toBeNull();
      expect(await saveAbridgement(db, original, [1])).toBeNull();
      const changed = await source();
      if (!changed) throw new Error("Missing changed transcript");
      const next = await saveAbridgement(db, changed, [1]);
      expect(next?.text).toBe("Only this sentence survives.");
      expect(next?.id).not.toBe(one?.id);
      await sql`update conversation set deleted_at=now() where id=${cid}`;
      expect(await source()).toBeNull();
      await sql`delete from conversation where id=${cid}`;
      expect(
        await sql`select 1 from conversation_abridgement where conversation_id=${cid}`,
      ).toHaveLength(0);
    } finally {
      await close();
      const client = connect(admin as string, { max: 1 });
      try {
        await client.unsafe(`drop database if exists "${name}" with (force)`);
      } finally {
        await client.end();
      }
    }
  },
  60000,
);
