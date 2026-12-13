import { describe, expect, test } from "bun:test";
import { randomUUID as id } from "node:crypto";
import { approve, authorise } from "../src/archive/approval";
import { offerKey } from "../src/archive/attio";
import { countDrive, invoiceHints } from "../src/archive/drive";
import {
  checkPdf,
  collect,
  compareInventory,
  fetchSelected,
  selectedSources,
} from "../src/archive/inventory";
import { type Config, digest, MAX_BATCH, sourceKey } from "../src/archive/model";
import { plan, reviewSchema, template } from "../src/archive/review";
import { hosted } from "../src/archive/transport";
import { worklist } from "../src/archive/worklist";
import { json, keys, packet, pdf, providerFixture, testReader } from "./archive-fixture";

describe("The transfer owner selects originals", () => {
  test("Listing the three sources never opens a PDF or stores a name, address, URL or token", async () => {
    const fx = await providerFixture();
    const inv = await collect(testReader(fx.send), fx.config);
    expect(inv.candidates).toHaveLength(4);
    expect(inv.counts).toMatchObject({
      notion_offers: 1,
      notion_invoices: 1,
      notion_stems: 1,
      attio_deals: 1,
      drive_items: 5,
      drive_native_documents: 1,
      drive_subfolders: 1,
      drive_shortcuts: 1,
      drive_other_files: 1,
    });
    expect(JSON.stringify(inv)).not.toMatch(
      /https:|do-not-log|private-name|never-cache|sales-notes|secret-customer-name|notion-read/,
    );
    const offer = inv.candidates.find(
      (c) => c.source.system === "notion" && c.family === "agreements",
    );
    expect(offer?.flags).toContain("no_acceptance_date");
    expect(offer?.echoOrgIds).toEqual([fx.orgId]);
    const bill = inv.candidates.find(
      (c) => c.source.system === "notion" && c.family === "invoices",
    );
    expect(bill?.echoOrgIds).toEqual([fx.orgId]);
    const drive = inv.candidates.find((row) => row.source.system === "drive");
    expect(drive).toMatchObject({
      invoiceNumberHint: "771",
      offerNumberHint: "301",
      dateHint: "2023-08-01",
      echoOrgIds: [fx.orgId],
      offerIds: [fx.offer.id],
    });
    expect(drive?.flags).toContain("filename_match_only");
    expect(inv.gaps.map((gap) => gap.reason).sort()).toEqual([
      "drive_native_documents",
      "drive_shortcuts",
      "drive_subfolders",
    ]);
    expect(fx.calls).toHaveLength(7);
    for (const { url, init } of fx.calls) {
      expect(init.redirect).toBe("error");
      expect(url).not.toContain("alt=media");
      if (url.includes("data_sources/")) {
        const fields = new URL(url).searchParams.getAll("filter_properties");
        expect(fields.length).toBeGreaterThan(0);
        expect(fields).not.toContain("Name");
        expect(new Headers(init.headers).get("Notion-Version")).toBe("2026-12-01");
      }
      if (url.includes("googleapis.com")) {
        const query = new URL(url).searchParams;
        expect(query.get("q")).toBe("'approved' in parents and trashed = false");
        expect(query.get("driveId")).toBe("annual");
        expect(query.get("fields")).not.toContain("owners");
      }
    }
  });

  test("The transfer owner can estimate Drive volumes without requesting titles or any file contents", async () => {
    const fx = await providerFixture();
    const counts = await countDrive(
      testReader(async (url, init) => {
        const fields = new URL(url).searchParams.get("fields");
        expect(fields).toContain("size");
        expect(fields).not.toMatch(/name|checksum|revision|owner|permission/i);
        const response = await fx.send(url, init);
        const data = (await response.json()) as { files: unknown[] };
        data.files.push(
          { ...fx.drive, id: "oversized", size: "27000000" },
          { ...fx.drive, id: "unknown", size: undefined },
        );
        return json(data);
      }),
      fx.config.drive,
    );
    expect(fx.calls).toHaveLength(1);
    expect(counts).toEqual([
      {
        folder: 1,
        purpose: "invoices",
        items: 7,
        pdfs: 3,
        pdfBytes: 27000000 + fx.bill.length,
        oversizedPdfs: 1,
        missingSize: 1,
        spreadsheets: 1,
        documents: 1,
        shortcuts: 1,
        folders: 1,
        other: 0,
      },
    ]);
  });

  test("The same invoice in Notion and Drive has one original and two source references", async () => {
    const p = await packet();
    expect(p.files.size).toBe(3);
    expect(p.decision("invoice").sourceKeys).toHaveLength(2);
    expect(p.build().filings).toHaveLength(3);
    expect(reviewSchema.safeParse(template(p.evidence, "test")).success).toBe(false);
    for (const { url, init } of p.fx.calls) {
      const auth = new Headers(init.headers).get("authorization");
      if (url.includes("amazonaws.com")) expect(auth).toBeNull();
      else if (url.includes("googleapis.com")) expect(auth).toBe("Bearer drive-read");
      else if (url.includes("attio.com")) expect(auth).toBe("Bearer attio-read");
      else expect(auth).toBe("Bearer notion-read");
    }
  });

  test("Each invoice attachment keeps its own revision and position, even when the bytes match", async () => {
    const fx = await providerFixture();
    const files = fx.invoice.properties["Invoice file"].files;
    files.push(structuredClone(files[0]!));
    const reader = testReader(fx.send);
    const inventory = await collect(reader, fx.config);
    const selected = inventory.candidates.filter((c) => c.family === "invoices");
    expect(selected).toHaveLength(3);
    const originals = await fetchSelected(
      reader,
      fx.config,
      inventory,
      {
        inventory: digest(inventory),
        sourceKeys: selected.map((c) => sourceKey(c.source)),
      },
      async () => {},
    );
    expect(originals.files).toHaveLength(1);
    expect(originals.files[0]?.sourceKeys).toHaveLength(3);
    for (const { url } of fx.calls.filter(({ url }) => url.includes("/pages/"))) {
      expect(new URL(url).searchParams.getAll("filter_properties")).toEqual(["Invoice file"]);
    }
  });

  test("Two offers that disagree about one customer stop both batches before any download", async () => {
    const fx = await providerFixture();
    const otherOffer = structuredClone(fx.offer);
    otherOffer.id = id();
    otherOffer.properties.ID.unique_id.number = 302;
    otherOffer.properties.Stems.relation = [];
    otherOffer.properties["Signed Offer PDF"].files[0]!.file.url =
      "https://prod-files-secure.s3.us-west-2.amazonaws.com/second.pdf?private=ignored";
    const secondDeal = structuredClone(fx.deals[0]!);
    secondDeal.id.record_id = id();
    secondDeal.values.offer_link[0]!.value = `https://app.notion.com/p/${otherOffer.id}`;
    const secondCompany = structuredClone(fx.companyData);
    secondCompany.id.record_id = id();
    secondCompany.values.echo_org_id[0]!.value = id();
    secondDeal.values.associated_company[0]!.target_record_id = secondCompany.id.record_id;
    const offers = [fx.offer, otherOffer];
    const reader = testReader(async (url, init) => {
      if (url.includes(fx.config.notion.offers))
        return json({ results: offers, has_more: false, next_cursor: null });
      if (url.endsWith(secondCompany.id.record_id)) return json({ data: secondCompany });
      return fx.send(url, init);
    });
    const first = await collect(reader, fx.config);
    const indirect = first.candidates.find((c) => c.offerNumberHint === "302")!;
    expect(indirect.flags).toContain("linked_org_hint");
    expect(indirect.echoOrgIds).toEqual([fx.orgId]);
    fx.deals.push(secondDeal);
    const inv = await collect(reader, fx.config);
    const list = worklist(inv);
    expect(list.groups).toHaveLength(2);
    const group = list.groups.find((g) => g.notionOrgIds.length)!;
    expect(group.echoOrgIds).toHaveLength(2);
    expect(group.items).toHaveLength(4);
    expect(group.items.every((row) => row.holds.includes("conflicting_organisations"))).toBe(true);
    expect(inv.counts.held_candidates).toBe(4);
    expect(inv.candidates.find((c) => c.source.system === "notion-task")?.holds).toEqual([]);
    expect(JSON.stringify(list)).not.toMatch(
      /secret-customer-name|private-name|https:|never-cache/,
    );
    for (const { key } of group.items) {
      expect(() =>
        selectedSources(fx.config, inv, { inventory: list.inventory, sourceKeys: [key] }),
      ).toThrow("held");
    }
    offers.reverse();
    fx.deals.reverse();
    const reversed = await collect(reader, fx.config);
    expect(worklist(reversed).groups).toEqual(list.groups);
    expect(fx.calls.every((c) => !c.url.includes("alt=media") && !c.url.includes(".pdf"))).toBe(
      true,
    );
  });

  test("An operator sees known copies together and cannot leave a disputed copy out", async () => {
    const fx = await providerFixture();
    const copy = { ...fx.drive, id: "another-file", name: "archived.pdf" };
    fx.files.push(copy);
    const inventory = await collect(testReader(fx.send), fx.config);
    const list = worklist(inventory);
    const rows = list.groups.flatMap((g) => g.items).filter((item) => item.system === "drive");
    expect(rows).toHaveLength(2);
    expect(rows[0]!.copyGroup).toBeTruthy();
    expect(rows[0]!.copyGroup).toBe(rows[1]!.copyGroup);
    const selection = { inventory: list.inventory, sourceKeys: [rows[0]!.key] };
    expect(() => selectedSources(fx.config, inventory, selection)).toThrow("all known copies");
    selection.sourceKeys.push(rows[1]!.key);
    expect(selectedSources(fx.config, inventory, selection)).toHaveLength(2);
    const disputed = inventory.candidates.find((c) => c.source.system === "drive")!;
    disputed.holds.push("unknown_offer");
    expect(() =>
      selectedSources(fx.config, inventory, { ...selection, inventory: digest(inventory) }),
    ).toThrow("held");
  });

  test("A newly discovered Drive copy of a Notion invoice needs review even if the first copy did not change", async () => {
    const p = await packet();
    p.fx.files.push({ ...p.fx.drive, id: "new-invoice-copy", name: "different.pdf" });
    const fresh = await collect(testReader(p.fx.send), p.fx.config);
    expect(() => compareInventory(p.inventory, fresh, p.evidence)).toThrow("Another copy");
    const invoice = p.decision("invoice");
    const notionKey = p.inventory.candidates.find(
      (c) => c.family === "invoices" && c.source.system === "notion",
    )!;
    const record = p.evidence.files.find((f) => f.sha256 === invoice.sha256)!;
    record.sourceKeys = invoice.sourceKeys = [sourceKey(notionKey.source)];
    p.review.evidenceDigest = digest(p.evidence);
    expect(p.build).toThrow("Another copy");
    p.review.decisions = p.review.decisions.filter((row) => row !== invoice);
    p.review.held.push({ sha256: invoice.sha256, reason: "unreviewed-copy" });
    expect(p.build().filings).toHaveLength(2);
    // Holding the invoice must not prevent release of unrelated agreements.
    const unchanged = structuredClone(p.inventory);
    unchanged.capturedAt = new Date().toISOString();
    expect(compareInventory(p.inventory, unchanged, p.evidence)).toBe(3);
    expect(() => compareInventory(p.inventory, fresh, p.evidence)).toThrow("Another copy");
  });

  test("A deal can identify a missing organisation but cannot override another organisation", async () => {
    const fx = await providerFixture();
    const inspect = async () =>
      (await collect(testReader(fx.send), fx.config)).candidates.filter(
        (c) => c.source.system !== "notion-task",
      );
    fx.offer.properties.Organisations.relation = [];
    const indirect = await inspect();
    expect(indirect).toHaveLength(3);
    for (const row of indirect) {
      expect(row.flags).toContain("stem_match_only");
      expect(row.notionOrgIds).toEqual([fx.stemPage.properties.Organisation.relation[0]!.id]);
      expect(row.holds).toEqual([]);
    }
    fx.offer.properties.Organisations.relation.push({ id: id() });
    expect((await inspect()).every((c) => c.holds.includes("conflicting_organisations"))).toBe(
      true,
    );
    fx.stemPage.properties.Organisation.has_more = true;
    expect((await inspect()).every((c) => c.holds.includes("incomplete_relation"))).toBe(true);
    fx.stemPage.in_trash = true;
    expect((await inspect()).every((c) => c.holds.includes("unknown_stem"))).toBe(true);
  });

  test("An offer, deal, referral, commission or linked CRM product can put the customer on hold", async () => {
    const fx = await providerFixture();
    const stem = fx.stemPage.properties;
    const offer = fx.offer.properties;
    const crm = fx.deals[0]!.values;
    const check = async () => {
      const inventory = await collect(testReader(fx.send), fx.config);
      expect(inventory.candidates.filter((c) => c.holds.includes("partner"))).toHaveLength(3);
      expect(JSON.stringify(inventory)).not.toContain("private-referrer");
    };
    offer.SubType.select = { name: "Partnership" };
    await check();
    offer.SubType.select = null;
    stem["Referred by"].select = { name: "private-referrer" };
    await check();
    stem["Referred by"].select = null;
    stem["Referrals / Sales Agent"].relation.push({ id: id() });
    await check();
    stem["Referrals / Sales Agent"].relation = [];
    stem["Sales Agent Commission"].number = 0.1;
    await check();
    stem["Sales Agent Commission"].number = null;
    crm.product_new.push({ option: { title: "Partnership" } });
    await check();
    crm.product_new = [];
    crm.deal_type.push({ option: { title: "Partnerschip" } });
    await check();
  });

  test("A final page that Notion marks incomplete cannot pass as a complete inventory", async () => {
    const fx = await providerFixture();
    const reader = testReader(async (url, init) => {
      if (url.includes(fx.config.notion.offers))
        return json({
          results: [],
          has_more: false,
          next_cursor: null,
          request_status: { type: "incomplete" },
        });
      return fx.send(url, init);
    });
    await expect(collect(reader, fx.config)).rejects.toThrow("Incomplete Notion result");
  });

  test("Finance can locate an original by a numeric hint without keeping the customer name", () => {
    for (const name of [
      "001_07-05-25_O124-client.pdf",
      "001_07-05-2025-O124-client CREDIT.pdf",
      "001_07-05-25_124_client.pdf",
    ])
      expect(invoiceHints(name)).toEqual({
        invoiceNumberHint: "001",
        offerNumberHint: "124",
        dateHint: "2025-05-07",
      });
    expect(invoiceHints("001_07-05-25_client.pdf")?.offerNumberHint).toBeNull();
    expect(invoiceHints("001_30-02-25_O310-client.pdf")).toBeNull();
    expect(invoiceHints("Factuur 272 - Client")).toBeNull();
  });
  test("An Attio link identifies a candidate, never a URL to follow", () => {
    const page = id();
    expect(offerKey(`https://app.notion.com/p/${page.replaceAll("-", "")}`)).toBe(`notion:${page}`);
    expect(offerKey("https://drive.google.com/file/d/example_123/view")).toBe("drive:example_123");
    for (const url of [
      `https://notion.so.example.test/${page}`,
      `https://drive.google.com@invalid.test/${page}`,
      "https://localhost:3000/doc",
      `http://www.notion.so/${page}`,
      "text",
    ])
      expect(offerKey(url)).toBeNull();
    for (const url of [
      "https://example.test/a.pdf",
      "https://s3.us-west-2.amazonaws.com/unknown/a.pdf",
      "https://files.notion.so:8080/a.pdf",
      "http://files.notion.so/a.pdf",
    ])
      expect(hosted(url)).toBeNull();
  });

  test("Missing files and credit flags need separate review, and partner offers stay on hold", async () => {
    const fx = await providerFixture();
    fx.stemPage.properties.Partnerships.relation.push({ id: id() });
    fx.invoice.properties.Krediet.checkbox = true;
    const reader = testReader(fx.send);
    const inv = await collect(reader, fx.config);
    const candidates = inv.candidates.filter((c) => c.source.system === "notion");
    expect(candidates.every((c) => c.holds.includes("partner"))).toBe(true);
    expect(candidates.find((c) => c.family === "invoices")?.flags).toContain(
      "credit_or_correction",
    );
    const start = fx.calls.length;
    await expect(
      fetchSelected(
        reader,
        fx.config,
        inv,
        { inventory: digest(inv), sourceKeys: inv.candidates.map((c) => sourceKey(c.source)) },
        async () => {},
      ),
    ).rejects.toThrow("held");
    expect(fx.calls.length).toBe(start);
    fx.offer.properties["Signed Offer PDF"].files = [];
    expect((await collect(reader, fx.config)).counts.offer_without_pdf).toBe(1);
  });

  test("Two linked companies pointing at the same echo ID cannot make the decision for staff", async () => {
    const fx = await providerFixture();
    const other = id();
    const duplicate = structuredClone(fx.deals[0]!);
    duplicate.id.record_id = id();
    duplicate.values.associated_company[0]!.target_record_id = other;
    fx.deals.push(duplicate);
    const inv = await collect(
      testReader(async (url, init) =>
        url.endsWith(other)
          ? json({ data: { ...fx.companyData, id: { ...fx.companyData.id, record_id: other } } })
          : fx.send(url, init),
      ),
      fx.config,
    );
    expect(inv.candidates.filter((c) => c.holds.includes("duplicate_echo_link"))).toHaveLength(3);
    expect(inv.counts.attio_companies).toBe(2);
  });

  test("A retry follows provider pagination and a partial or repeated page stops inventory", async () => {
    const fx = await providerFixture();
    let attempts = 0;
    const reader = testReader(async (url, init) => {
      if (url.includes("googleapis.com")) {
        attempts++;
        if (attempts === 1)
          return new Response("", { status: 429, headers: { "retry-after": "1" } });
        if (attempts === 2) return json({ files: [], nextPageToken: "more" });
        expect(new URL(url).searchParams.get("pageToken")).toBe("more");
      }
      return fx.send(url, init);
    });
    expect((await collect(reader, fx.config)).counts.drive_items).toBe(5);
    expect(attempts).toBe(3);
    for (const result of [
      { files: [], incompleteSearch: true },
      { files: [], nextPageToken: "again" },
    ]) {
      await expect(
        collect(
          testReader((url, init) =>
            url.includes("googleapis.com") ? Promise.resolve(json(result)) : fx.send(url, init),
          ),
          fx.config,
        ),
      ).rejects.toThrow();
    }
  });

  test("A file moved, replaced or changed during a download never becomes evidence", async () => {
    for (const change of ["drive", "notion", "bytes", "during", "size", "root"]) {
      const fx = await providerFixture();
      const reader = testReader(async (url, init) => {
        const res = await fx.send(url, init);
        if (url.includes("alt=media") && change === "during") fx.drive.headRevisionId = "changed";
        if (url.includes("alt=media") && change === "bytes")
          return new Response(new Uint8Array(fx.bill.length));
        if (url.includes("alt=media") && change === "size")
          return new Response(fx.bill, { headers: { "content-length": "30000000" } });
        return res;
      });
      const inv = await collect(reader, fx.config);
      if (change === "drive") fx.drive.parents = ["unapproved"];
      if (change === "notion") fx.offer.last_edited_time = "2025-01-01T00:00:00.000Z";
      const cfg: Config = structuredClone(fx.config);
      if (change === "root") cfg.drive[0]!.parentId = "another";
      const candidate = inv.candidates.find((c) =>
        change === "notion"
          ? c.source.system === "notion" && c.family === "agreements"
          : c.source.system === "drive",
      )!;
      let saved = false;
      await expect(
        fetchSelected(
          reader,
          cfg,
          inv,
          { inventory: digest(inv), sourceKeys: [sourceKey(candidate.source)] },
          async () => {
            saved = true;
          },
        ),
      ).rejects.toThrow();
      expect(saved).toBe(false);
    }
  });

  test("A selection cannot silently expand to more than the batch limit", async () => {
    const fx = await providerFixture();
    const reader = testReader(fx.send);
    const inv = await collect(reader, fx.config);
    for (const sourceKeys of [
      [],
      [id()],
      Array.from({ length: MAX_BATCH + 1 }, () => id()),
      ["same", "same"],
    ]) {
      await expect(
        fetchSelected(
          reader,
          fx.config,
          inv,
          { inventory: digest(inv), sourceKeys },
          async () => {},
        ),
      ).rejects.toThrow();
    }
  });
  test("Truncated, non-PDF and active files stay out of the archive", async () => {
    const bytes = await pdf("nonempty");
    for (const bad of [bytes.slice(0, -12), Buffer.from("not pdf"), await pdf("action", true)])
      await expect(checkPdf(bad)).rejects.toThrow();
  });
});

describe("Independent review", () => {
  test("Sorting the review never assigns another original to a customer", async () => {
    const p = await packet();
    const before = p.build().filings.map((f) => f.decision.sha256);
    p.review.decisions.reverse();
    expect(p.build().filings.map((f) => f.decision.sha256)).toEqual(before.reverse());
    p.decision("agreement").sourceKeys = p.decision("invoice").sourceKeys;
    expect(p.build).toThrow("source list");
  });
  test("The reviewer can hold a document but cannot omit it from the count", async () => {
    const p = await packet();
    const held = p.review.decisions.pop()!;
    expect(p.build).toThrow("exactly one");
    p.review.held.push({ sha256: held.sha256, reason: "missing-proof" });
    expect(p.build().filings).toHaveLength(2);
    p.review.held.push({ sha256: held.sha256, reason: "duplicate" });
    expect(p.build).toThrow();
  });
  test("Wrong proof, future dates, partner cases and unknown scope all block review", async () => {
    const p = await packet();
    const d = p.decision("invoice");
    const good = structuredClone(d);
    for (const update of [
      { documentDate: "2999-01-01" },
      { reference: "an address@example.test" },
      { evidence: p.decision("agreement").evidence },
      { evidence: { ...d.evidence, noPartnerOrHandoff: false } },
      { scope: { type: "workspaces", workspaces: [] } },
      { scope: { type: "workspaces", workspaces: [p.workspace, p.workspace] } },
      { orgId: id() },
      { entity: { ...d.entity, registration: "123456" } },
    ]) {
      Object.assign(d, good, update);
      expect(p.build).toThrow();
    }
  });
  test("An expired review cannot release documents later", async () => {
    const p = await packet();
    p.review.releaseBefore = "2001-01-01T00:00:00.000Z";
    expect(p.build).toThrow("release window");
  });
  test("Rechecking the selected revisions ignores unrelated changes but stops when a company link moves", async () => {
    const p = await packet();
    const current = await collect(testReader(p.fx.send), p.fx.config);
    current.counts.unrelated = 1;
    expect(compareInventory(p.inventory, current, p.evidence)).toBe(4);
    p.fx.companyData.values.echo_org_id[0]!.value = id();
    const changed = await collect(testReader(p.fx.send), p.fx.config);
    expect(() => compareInventory(p.inventory, changed, p.evidence)).toThrow(
      "customer link changed",
    );
    current.candidates.pop();
    expect(() => compareInventory(p.inventory, current, p.evidence)).toThrow();
  });
  test("The destination, inventory and proof file must match the reviewed packet", async () => {
    const p = await packet();
    expect(() => plan(p.inventory, p.evidence, p.review, "other")).toThrow();
    p.inventory.candidates.reverse();
    expect(p.build).toThrow();
    p.inventory.candidates.reverse();
    p.evidence.files[0]!.size++;
    expect(p.build).toThrow();
  });
  test("A different person and a different key must approve the exact batch", async () => {
    const { trust, sign, a } = keys();
    const batch = digest("batch");
    const receipts = sign(batch);
    expect(() => authorise(trust, batch, receipts.prepare, receipts.publish)).not.toThrow();
    expect(() => authorise(trust, digest("changed"), receipts.prepare, receipts.publish)).toThrow();
    expect(() =>
      authorise(trust, batch, receipts.prepare, {
        ...receipts.publish,
        signature: receipts.prepare.signature,
      }),
    ).toThrow();
    for (const actor of ["one", "other"]) {
      trust.signers.push({ actor, role: "publish", publicKey: a.publicKey });
      expect(() =>
        authorise(trust, batch, receipts.prepare, approve("publish", actor, batch, a.privateKey)),
      ).toThrow();
    }
  });
});
