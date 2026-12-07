import { expect, test } from "bun:test";
import { schema } from "@dembrane/db";
import {
  MESSAGE_VISIBILITIES,
  TICKET_CATEGORIES,
  TICKET_KINDS,
  TICKET_SCOPES,
  TICKET_SOURCES,
  TICKET_STATUSES,
} from "../src/model";

test("the database checks allow exactly the model's lists", () => {
  expect(schema.SUPPORT_TICKET_LISTS).toEqual({
    status: TICKET_STATUSES,
    kind: TICKET_KINDS,
    scope: TICKET_SCOPES,
    category: TICKET_CATEGORIES,
    source: TICKET_SOURCES,
    visibility: MESSAGE_VISIBILITIES,
  });
});
