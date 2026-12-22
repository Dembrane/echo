-- Expand-only: chunk runs the stranded-chunk sweep is done with. A new table, so no lock on an
-- existing one. Safe to run twice.
CREATE TABLE IF NOT EXISTS "stranded_chunk_run_closed" (
	"workflow_id" text PRIMARY KEY NOT NULL,
	"closed_at" timestamp with time zone DEFAULT now() NOT NULL
);
