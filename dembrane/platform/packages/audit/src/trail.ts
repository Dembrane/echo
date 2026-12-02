import type { Db } from "@dembrane/db";
import type { Logger } from "@dembrane/observability";
import { actorLookup } from "./actors";
import { objectNames } from "./names";
import { scopeResolver } from "./scope";
import { auditWriter } from "./writer";

/** What recording a request needs: where things live and their names, people, the writer. */
export function auditTrail(db: Db, logger: Logger, opts?: Parameters<typeof auditWriter>[2]) {
  return {
    resolve: scopeResolver(db),
    actors: actorLookup(db),
    names: objectNames(db),
    writer: auditWriter(db, logger, opts),
  };
}

export type AuditTrail = ReturnType<typeof auditTrail>;
