import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { PDFDocument } from "pdf-lib";
import postgres from "postgres";
import * as K from "../src/contract";
import { accountsRoutes } from "../src/routes";
import { admin, call, dropDatabase, type World, world } from "./helpers";

// A voided or declined document stays that way while other requests are in flight.
const run = admin ? describe : describe.skip;
const DB = `accounts_status_${process.pid}`;

run("a closed document stays closed", () => {
  setDefaultTimeout(60_000);
  let w: World;
  const C = () => `/api/v2/orgs/${w.orgId}/account`;
  const S = () => `/api/v2/admin/accounts/${w.orgId}`;

  beforeAll(async () => {
    w = await world(DB, accountsRoutes);
  });
  afterAll(async () => {
    await w?.close();
    await dropDatabase(DB);
  });

  const push = async (body: Record<string, unknown>) => {
    const r = await call(w, "POST", `${S()}/documents`, "staff", {
      kind: "other",
      title: "Work plan",
      requires_signature: true,
      ...body,
    });
    expect(r.status).toBe(201);
    return K.PushDocumentResponse.parse(r.data).document.id;
  };
  const sent = () => push({ body: "# Plan\n\nWe start at nine." });

  /**
   * Runs `act` while another connection holds the closing change uncommitted, and commits
   * once act's own write is waiting on that row: act read the old state.
   */
  async function whileClosing(id: string, status: string, act: () => Promise<{ status: number }>) {
    const other = postgres(w.url, { max: 1, onnotice: () => {} });
    const watch = postgres(w.url, { max: 1, onnotice: () => {} });
    try {
      let acting: Promise<{ status: number }> = Promise.resolve({ status: 0 });
      await other.begin(async (tx) => {
        await tx`update account_document set status = ${status} where id = ${id}`;
        let done = false;
        acting = act().finally(() => {
          done = true;
        });
        for (let i = 0; i < 1000 && !done; i++) {
          const [row] = await watch`select count(*)::int as n from pg_stat_activity
            where datname = current_database() and wait_event_type = 'Lock'`;
          if (row?.n) return;
          await Bun.sleep(5);
        }
        if (!done) throw new Error("act neither finished nor waited");
      });
      const response = await acting;
      const [row] = await watch`select status from account_document where id = ${id}`;
      return { response: response.status, document: row?.status as string };
    } finally {
      await other.end();
      await watch.end();
    }
  }

  const view = (id: string) => () => call(w, "POST", `${C()}/documents/${id}/view`, "admin");
  const decline = (id: string) => () =>
    call(w, "POST", `${C()}/documents/${id}/decline`, "admin", {});

  test("opening it while staff void it leaves it void", async () => {
    const id = await sent();
    expect(await whileClosing(id, "void", view(id))).toEqual({ response: 200, document: "void" });
  });

  test("opening it while the customer declines it leaves it declined", async () => {
    const id = await sent();
    expect(await whileClosing(id, "declined", view(id))).toEqual({
      response: 200,
      document: "declined",
    });
  });

  test("declining it while staff void it is refused", async () => {
    const id = await sent();
    w.jobs.jobs.length = 0;
    expect(await whileClosing(id, "void", decline(id))).toEqual({
      response: 409,
      document: "void",
    });
    expect(w.jobs.of("accounts.deliver-event")).toHaveLength(0);
  });

  test("sending a draft while it is voided does not send it", async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage();
    const id = await push({ pdf_base64: Buffer.from(await pdf.save()).toString("base64") });
    const set = await call(w, "PUT", `${S()}/documents/${id}/fields`, "staff", {
      fields: [
        { page: 1, x: 0.1, y: 0.1, width: 0.3, height: 0.06, kind: "signature", label: "Sign" },
        { page: 1, x: 0.1, y: 0.3, width: 0.3, height: 0.03, kind: "name", label: "Name" },
      ],
    });
    expect(set.status).toBe(200);
    const send = () => call(w, "POST", `${S()}/documents/${id}/send`, "staff", {});
    expect(await whileClosing(id, "void", send)).toEqual({ response: 409, document: "void" });
  });

  test("opening and declining a sent document still work, and a void one stays closed", async () => {
    const id = await sent();
    expect((await view(id)()).data).toEqual({ status: "viewed" });
    expect((await decline(id)()).status).toBe(200);
    expect((await view(id)()).data).toEqual({ status: "declined" });
    const other = await sent();
    expect((await call(w, "POST", `${S()}/documents/${other}/void`, "staff", {})).status).toBe(200);
    expect((await view(other)()).data).toEqual({ status: "void" });
    expect((await decline(other)()).status).toBe(409);
  });
});
