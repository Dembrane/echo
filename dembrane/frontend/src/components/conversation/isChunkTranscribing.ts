// An empty transcript is done: two parts read in one call keep the words on the first. A part
// without a file is never transcribed: its audio was deleted.
export const isChunkTranscribing = (chunk: {
	error?: string | null;
	path?: string | null;
	transcript?: string | null;
}) =>
	chunk.path !== null &&
	chunk.transcript !== "" &&
	!chunk.transcript?.trim() &&
	!chunk.error;
