import type { Db } from "@dembrane/db";
import type { Logger } from "@dembrane/observability";
import type { Bucket, ObjectDeps } from "../objects";

/**
 * `off` does nothing. `report` logs counts and ids and changes nothing: no notice, no email,
 * no deletion. `execute` does all three, from the start day on.
 */
export type AudioInactivityMode = "off" | "report" | "execute";

export interface AudioInactivityDeps {
  readonly db: Db;
  /** Participant audio. */
  readonly audio: Bucket;
  readonly audioPaths: ObjectDeps["audioPaths"];
  readonly logger: Logger;
  readonly mode: AudioInactivityMode;
  /** The Amsterdam day this was switched on; nothing is noticed or deleted before it. */
  readonly since: string | null;
  readonly backupRetentionDays: number;
  /**
   * What became of a sent email, where the mail provider can tell. Without it a sent email
   * counts as received.
   */
  readonly delivery?: ((messageId: string) => Promise<Delivery>) | undefined;
  readonly now: () => Date;
}

export type Delivery = "delivered" | "bounced" | "pending";

/** Why a notice was closed without deleting. */
export type CancelReason =
  | "activity"
  | "kept"
  | "exempt"
  | "restarted"
  | "before_start"
  | "project_gone";
