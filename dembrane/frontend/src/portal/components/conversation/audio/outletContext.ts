/** What the recording screen hands the screens it hosts (the deck, the conversation view). */
export interface AudioOutletContext {
	/** From the recording screen's liveness ping. */
	connectionHealthy?: boolean;
	recordingTime: number;
	isRecording: boolean;
	isFinishing: boolean;
	/**
	 * Cuts the running chunk now. `until` is the timestamp the chunk was given; `landed`
	 * settles when the server has the chunk. Null when nothing was cut.
	 */
	flushAudio: () => Promise<{ until: string; landed: Promise<void> } | null>;
	/** Milliseconds of sound above the speech threshold since the recorder started. */
	speechMs: () => number | null;
	/** Stop then Finish, the same path as the buttons. */
	finishRecording: () => Promise<void>;
	/** Chunks the server accepted since this page loaded. Verify waits on it for its first audio. */
	chunksLanded: number;
	/** The deck opens on its first card, past "Start checking" (the host's preview). */
	skipInstructions?: boolean;
}
