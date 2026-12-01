import type { Db } from "@dembrane/db";
import type { Logger } from "@dembrane/observability";
import { actorLookup } from "./actors";
import { scopeResolver } from "./scope";
import { auditWriter } from "./writer";

/** What recording a request needs: where things live, who people are, and the writer. */
export function auditTrail(db: Db, logger: Logger, opts?: Parameters<typeof auditWriter>[2]) {
  return {
    resolve: scopeResolver(db),
    actors: actorLookup(db),
    writer: auditWriter(db, logger, opts),
  };
}

export type AuditTrail = ReturnType<typeof auditTrail>;
