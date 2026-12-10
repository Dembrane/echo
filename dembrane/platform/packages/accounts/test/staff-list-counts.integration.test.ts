import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { openTicket } from "@dembrane/support";
import * as K from "../src/contract";
import { accountsRoutes } from "../src/routes";
import { admin, call, dropDatabase, type World, world } from "./helpers";

// The staff list's per-organisation counts.
const run = admin ? describe : describe.skip;
const DB = `accounts_staff_counts_${process.pid}`;

run("the staff list counts what is open per organisation", () => {
  setDefaultTimeout(60_000);
  let w: World;
  beforeAll(async () => {
    w = await world(DB, accountsRoutes);
  });
  afterAll(async () => {
    await w?.close();
    await dropDatabase(DB);
  });

  const row = async (orgId: string) =>
    K.AccountList.parse(
      (await call(w, "GET", "/api/v2/admin/accounts?limit=200", "staff")).data,
    ).accounts.find((a) => a.id === orgId);

  test("an open question and an open task show on the organisation's row", async () => {
    const before = await row(w.orgId);
    const asked = await call(w, "POST", `/api/v2/orgs/${w.orgId}/account/tickets`, "admin", {
      subject: "Where is my invoice?",
      body: "I cannot find it.",
    });
    expect(asked.status).toBe(201);
    const task = await call(w, "POST", `/api/v2/admin/accounts/${w.orgId}/tasks`, "staff", {
      title: "Upload your logo",
    });
    expect(task.status).toBe(201);

    const after = await row(w.orgId);
    expect(after?.open_tickets).toBe((before?.open_tickets ?? 0) + 1);
    expect(after?.open_tasks).toBe((before?.open_tasks ?? 0) + 1);
  });

  test("a resolved question and an internal ticket are not open questions", async () => {
    const before = (await row(w.orgId))?.open_tickets ?? 0;
    const asked = K.Ticket.parse(
      (
        await call(w, "POST", `/api/v2/orgs/${w.orgId}/account/tickets`, "admin", {
          subject: "Done soon",
          body: "Nearly there.",
        })
      ).data,
    );
    expect((await row(w.orgId))?.open_tickets).toBe(before + 1);
    const closed = await call(
      w,
      "POST",
      `/api/v2/admin/accounts/${w.orgId}/tickets/${asked.id}/close`,
      "staff",
    );
    expect(closed.status).toBe(200);
    await openTicket(w.db, {
      orgId: w.orgId,
      scope: "internal",
      kind: "internal",
      source: "staff",
      subject: "Renewal risk",
      body: "Watch this one.",
      openedBy: w.people.staff.directusUserId,
      by: "staff",
      requesterUserId: null,
      now: w.clock.now.toISOString(),
    });
    expect((await row(w.orgId))?.open_tickets).toBe(before);
  });

  test("the card counts open and total tickets in every scope, internal ones left out", async () => {
    const card = async () =>
      K.AccountCard.parse(
        (await call(w, "GET", `/api/v2/admin/accounts/${w.orgId}`, "staff")).data,
      );
    const before = await card();
    const opened = (scope: "workspace" | "internal") =>
      openTicket(w.db, {
        orgId: w.orgId,
        scope,
        kind: scope === "internal" ? "internal" : "request",
        source: scope === "internal" ? "staff" : "app",
        subject: "Export fails",
        body: "It spins.",
        openedBy: w.people.admin.directusUserId,
        by: scope === "internal" ? "staff" : "requester",
        requesterUserId: scope === "internal" ? null : w.people.admin.directusUserId,
        now: w.clock.now.toISOString(),
      });
    await opened("workspace");
    await opened("internal");
    const asked = K.Ticket.parse(
      (
        await call(w, "POST", `/api/v2/orgs/${w.orgId}/account/tickets`, "admin", {
          subject: "Invoice",
          body: "Where is it?",
        })
      ).data,
    );
    await call(w, "POST", `/api/v2/admin/accounts/${w.orgId}/tickets/${asked.id}/close`, "staff");
    const after = await card();
    expect([after.open_tickets, after.total_tickets]).toEqual([
      before.open_tickets + 1,
      before.total_tickets + 2,
    ]);
    const listed = await row(w.orgId);
    expect(listed?.open_tickets).toBe(after.open_tickets);
  });
});
