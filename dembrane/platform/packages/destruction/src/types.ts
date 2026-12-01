import type { DestroyableType } from "@dembrane/db";

export type { DestroyableType };

/** `report` logs what would be destroyed and changes nothing; `execute` destroys. */
export type DestructionMode = "report" | "execute";

export type MetadataMode = "delete" | "anonymise" | "keep";
export const METADATA_MODES: readonly MetadataMode[] = ["delete", "anonymise", "keep"];

export const DEFAULT_GRACE_DAYS = 7;
export const MAX_GRACE_DAYS = 30;

export interface Target {
  readonly type: DestroyableType;
  readonly id: string;
}

/** Who or what carries a destruction out, and the action new records are grouped under. */
export interface Actor {
  readonly executor: "user" | "schedule";
  /** app_user id when a person asked for it to happen now. */
  readonly userId: string | null;
  readonly batchId: string;
}

/** Participant transcriptions kept only to count audio hours: no content, not a deletion. */
export const METERING_SOURCE = "STATELESS_TRANSCRIPTION";
