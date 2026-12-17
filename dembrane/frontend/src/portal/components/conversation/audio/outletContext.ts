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
	/** Last chunk from Stop, before the recorder restarts for spoken feedback. */
	stoppedAudio?: Promise<void>;
	/** Milliseconds of sound above the speech threshold since the recorder started. */
	speechMs: () => number | null;
	/** Stop then Finish, the same path as the buttons. */
	finishRecording: () => Promise<void>;
	/** Chunks the server accepted since this page loaded. Verify waits on it for its first audio. */
	chunksLanded: number;
	/** Stop: pauses and opens the Now paused menu. Back on Talk's Card 1. */
	pause?: () => void;
	/** Back to the Talk lens. Back in Verify when there is nothing to undo. */
	toTalk?: () => void;
	/** The deck opens on its first card, past "Start checking" (the host's preview). */
	skipInstructions?: boolean;
}
