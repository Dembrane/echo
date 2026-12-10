---
title: Watch a live room with Monitor
description: Follow participants as they scan, set up, record and finish during a live session, and spot connection or microphone issues early.
audience: host
generated_by: echo-docs-refresh-2026-12
---

# Watch a live room with Monitor

When several tables or groups record at the same time, "Monitor" (Beta) lets you see who is scanning, recording or stuck without walking around and interrupting conversations. Open "Monitor" in the project sidebar. Anyone who can read the project's conversations can open it, observers included.

![Monitor page showing Live participant flow and Live monitoring tiles](../../assets/screenshots/host-live-monitor.png)

The page updates automatically. If your own connection drops, it shows "Reconnecting" and refreshes every 5 seconds until it is back.

## 1. Check the flow as people arrive

At the top of the page, "Live participant flow" counts participants across five columns:

- "Scanned": opened the portal and has not accepted the privacy card yet.
- "Setting up": accepted the privacy card or is filling in the start form.
- "Recording page": on the recording screen, waiting, paused or away.
- "Live": recording right now.
- "Finished": finished, or left without finishing.

Click any visitor in the flow to open "Visitor details" and see their timeline ("Scanned the QR", "Accepted terms", "Entered details"). Need to put the QR code back up for late arrivals? Use the small QR code or the "Host guide" button in the top bar.

## 2. Scan the Live monitoring grid

Below the flow, "Live monitoring" shows one tile per conversation from the last 30 minutes. Switch between "By tag" (handy when tables pick a tag at the start) and "By status".

Summary badges above the grid show the whole room at a glance: "# live", "# offline", "# audio stopped", "# transcribing", "# with errors" and "Catch up ~N min" (a rough estimate for the transcription queue).

Each tile shows the participant's name (or "Anonymous participant"), recorded time, a state pill, a five-bar microphone level meter whilst audio arrives, and icons for "Weak network" or "Low battery" when reported by the phone.

## 3. Act on warnings early

| Signal on a tile | What it means | What to do |
|---|---|---|
| "Audio was coming in but stopped." | The phone is still connected, but no audio arrived for 45 seconds. | Walk over quietly and check their screen and microphone. |
| "Away" | Their screen is locked or the browser tab is hidden. Recording pauses until they return. | Remind them to keep the screen awake whilst speaking. |
| "Offline" | Contact was lost with a phone that was recording. | Check their connection. Audio stays saved on their device for up to 7 days and uploads once they reconnect. |
| "Error" | A recent piece of audio could not be transcribed (the recording itself is saved). | Let them finish; inspect or retranscribe the conversation afterwards. |

## 4. Tidy names and tags on the fly

Click any tile to open its "Conversation" dialog. From there you can:

- Check the full "Timeline" (from scanning the QR code to "Last audio").
- Edit "Participant name" and "Tags" whilst the session is still fresh in your mind.
- Press "Open conversation" to read the transcript so far, or "Delete" to remove a stray test recording.

Monitor shows live portal conversations only; uploaded audio files, retranscribed copies and spoken words do not appear on tiles. For the full reference of every state pill and status group, see [the live monitor](../../features/live-monitor.md).

## Related

- [Collect recordings, uploads and text](./collecting-conversations.md): share the QR code, brief the room and handle offline phones.
- [Review, edit and export transcripts](./transcripts-and-conversations.md): tidy and export conversations after the session.
- [The live monitor](../../features/live-monitor.md): canonical feature reference.
- [Recording](../../features/recording.md): how audio is saved and sent from phones.
