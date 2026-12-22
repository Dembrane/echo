// An empty transcript is done: two parts read in one call keep the words on the first.
export const isChunkTranscribing = (chunk: {
	error?: string | null;
	transcript?: string | null;
}) => chunk.transcript !== "" && !chunk.transcript?.trim() && !chunk.error;
