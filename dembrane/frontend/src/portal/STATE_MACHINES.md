# Portal state machines

How the participant portal's state moves: each machine's states, what must always hold, and
its transitions. After that, the invalid states the code could reach and what became of them.

Change a machine and this file in the same commit. A new finding needs a failing test before
it counts as a bug.

## Two portals, one flag

| | Today's portal | Next portal |
| --- | --- | --- |
| Routes | `src/portal/routes.tsx` | `src/portal/next/routes.tsx` |
| When | `WEB_PORTAL_NEXT` unset or `false` | `WEB_PORTAL_NEXT=true` on the web server |
| For one tab | `?portal=current` | `?portal=next` |

- `isPortalNext` in `src/config.ts` decides once, when the page loads. A recording under way
  never changes portal.
- A screen lives in `next/` only once it differs. Every other screen is shared, and so is the
  outbox, so either portal sends audio the other one kept.
- If the next portal's code can't load, today's portal opens.
- The fixes below are in the next portal only. Today's portal still has every bug listed.
- A fix made to a file in `src/portal` that has a namesake in `next/` has to be made in both.
- To retire the flag, move each file in `next/` over its namesake, then delete `next/`,
  `PORTAL_NEXT` and `WEB_PORTAL_NEXT`.

## How the machines fit together

```text
start ──> audio screen ──> finish page
             │  recorder         is the mic on
             │  session          what the participant did with the recording
             │  finish attempt   waiting for audio, then closing
             │  Verify, Explore  side trips while recording
             └> outbox           slice group ──> chunk ──> server
                                 drain lock: which tab sends
```

The recorder and the session are separate machines. Most of the confirmed bugs were the two
of them disagreeing.

## Recorder

`useChunkedAudioRecorder`. Implicit: `isStarting`, `isRecording`, the start token and the
live stream.

| State | `isStarting` | `isRecording` | Microphone |
| --- | --- | --- | --- |
| idle | no | no | off |
| starting | yes | no | asked for |
| recording | no | yes | on |

Invariants:

1. The microphone is on only in `recording`, and only while the screen is mounted.
2. Only the latest start may change state. `startTokenRef` names it, and every stop moves it on.
3. Each `MediaRecorder` is one chunk, and each chunk is either sealed or discarded.

| From | Event | To | Effect |
| --- | --- | --- | --- |
| idle | start | starting | asks for the mic |
| starting | mic granted | recording | first chunk, 30 s chunk timer, 1 s clock |
| starting | chosen mic missing | starting | *next:* asks for the default mic. *today:* permission error |
| starting | refused | idle | `permissionError`; the only way on is a reload |
| starting | stop, or screen closed | idle | a late mic is given back. *today:* closing doesn't cancel |
| starting, recording | start | unchanged | ignored |
| recording | 30 s | recording | chunk sealed, next one begun |
| recording | first chunk under 1 KB | recording | chunk discarded |
| recording | second in a row under 1 KB, or the next chunk can't start | recording | alert sound, reports an interruption; the screen stops it |
| recording | stop, or screen closed | idle | last chunk sealed. *today:* closing leaves the timers running |
| recording | restart on another mic (*next*) | starting | last chunk sealed, clock goes on |

## Recording session

`recordingSession.ts`, an explicit reducer shared by both portals. It records what the
participant did. `live` adds nothing: the recorder alone decides.

Invariants:

1. `deleted` is final. `wrappedUp` only finishes or becomes `deleted`.
2. In `wrappedUp`, `deleted` and `interrupted` the recorder is off.
3. `paused` without the confirm modal lasts only while the recorder is starting.

| From | Event | To |
| --- | --- | --- |
| live | `stop` | paused at that time, confirming |
| live | `confirmFinish` | paused with no time, confirming |
| paused, finishing | `resume` | paused, not confirming (live if it had no time) |
| paused | `recordingStarted`, `switchToText` | live |
| paused | `finishStarted` | finishing |
| finishing | `finishFailed` | paused |
| finishing | `finishSucceeded` | finishing, modal closed |
| live, paused, interrupted | `wrapUp` | wrappedUp |
| finishing | `wrapUp` | finishing |
| wrappedUp | `finishStarted` / `finishFailed` | wrappedUp, finishing on / off |
| interrupted | `reconnectStarted` | interrupted, reconnecting, then the page reloads |
| any but wrappedUp, deleted | `interrupted` | interrupted |
| any | `conversationDeleted` | deleted |

Any other pair leaves the session as it is.

## Finish attempt

`finishAttemptRef` in `ParticipantConversationAudio`. Each press of Finish is its own attempt.

Invariant: only the current attempt, on a screen still open, may navigate, toast or move the
session.

| From | Event | To | Effect |
| --- | --- | --- | --- |
| none | Finish | waiting | stops the recorder, waits for the outbox with no time limit |
| waiting | audio all sent | sending | asks the server to finish |
| waiting, sending | Resume | none | the attempt is called off |
| sending | accepted | none | goes to the finish page |
| waiting, sending | failed | none | toast, back to the confirm modal |
| waiting, sending | screen closed | none | *next:* still finishes, but moves no one. *today:* navigates |

## Slice group

`outboxStore.ts`, table `slices`: the chunk being recorded, kept a second at a time.

Invariant: a group whose recording lock is held is never sealed by a drainer.

| From | Event | To |
| --- | --- | --- |
| none | first slice | growing, recording lock held |
| growing | seal | one queued chunk, in one transaction |
| growing | discard | gone |
| growing | tab dies | orphaned, lock released |
| orphaned | a drainer starts | queued, or gone if under 1 KB or over 30 days old |

A browser that can't list locks recovers nothing, because a live group looks the same as an
orphaned one.

## Queued chunk

`outboxStore.ts` table `outbox`, moved by `drainOutbox.ts`.

Invariants:

1. A chunk leaves the device only when the server has it, says the conversation is gone, or 30
   days have passed.
2. Chunks of one conversation go in order. A parked chunk is stepped over.
3. One chunk is stored once: `claimUpload` keeps the first upload, and the server answers a
   repeated confirm with the chunk it has.

| From | Event | To |
| --- | --- | --- |
| queued | uploaded to storage | uploaded |
| uploaded | confirmed | delivered, removed |
| uploaded | 400, file not found | queued, backing off |
| queued, uploaded | 402, or the token is refused | parked for an hour, or until the next visit |
| queued, uploaded | other 403, 404, 410 | dropped |
| queued, uploaded | anything else | same, backing off 2 s up to 60 s |
| parked | due again | queued |

Nothing waits on parked audio, so it never holds up Finish.

## Drain lock

`OutboxProvider.tsx`: one tab sends at a time, through the Web Lock `portal-audio-outbox-v2`.

Invariant: a tab that lost the lock stops before its next confirm.

| From | Event | To |
| --- | --- | --- |
| none | page opens, hidden | waiting in turn |
| none, waiting | page opens or becomes visible | draining, taken from the other tab |
| draining | another tab takes it | waiting |
| draining, but frozen meanwhile | wakes and finds it lost | stops at once, then takes it back |
| draining | database trouble | none, asks again later |

Without Web Locks every tab drains, and invariant 3 of the queued chunk keeps that safe.

## Direct upload

`useUploadConversationChunk`: used when the device can't store audio. In memory only.

`uploading` → `confirming` → `sent`, or `failed` after 20 upload or 5 confirm retries.
A 402, 403, 404 or 410 fails at once.

## Connection checks

| Machine | States | Moves |
| --- | --- | --- |
| Storage check, `useS3ConnectivityCheck` | pending, checking, passed, failed | Runs once the conversation has loaded. `passed` is kept for the tab. `failed` goes back to checking on Retry. Record needs `passed`. |
| Connection health, `usePingConnectionHealth` | healthy, trouble | Two failed pings in a row mean trouble. One answer clears it. |
| Silence watch, `ParticipantRecordingWaveform` | sound, silent, reported | 8 s without any signal opens the settings. A pause resets it. |

## Starting a conversation

`ParticipantInitiateForm`.

Invariant: one arrival makes at most one conversation.

| From | Event | To |
| --- | --- | --- |
| arriving | nothing to ask, or `skipOnboarding=1` with a name | starting by itself |
| arriving | otherwise | asking |
| starting by itself | Continue | *next:* unchanged. *today:* a second request |
| starting by itself | remounted | unchanged; the module-level map holds the request |
| starting by itself | failed | asking, with the error |
| asking | Continue | starting |
| starting | failed | asking. *next:* answers kept. *today:* name cleared |
| starting | 402 | refused, no Continue |
| starting | created | the audio or text screen |

Onboarding before it is a list of cards with an index. Next needs the card's checkbox ticked
when it has one. Consent is sent only when the privacy card was shown.

## Microphone check

`MicrophoneCheck`, on the start page and in the settings.

`loading devices` → `testing` → `heard` ⇄ `not heard`, or `denied`. In the settings, another mic
goes through `confirming` first. Confirming saves the choice in the `micDeviceId` cookie, then
sends the window event `microphoneDeviceChanged`.

| Recorder when the event arrives | Next portal | Today's portal |
| --- | --- | --- |
| idle | unchanged | unchanged |
| starting | starts on the new mic | stuck in paused |
| recording | goes on with the new mic, at the same time | stops |

## Verify

`VerifySelection`, then `VerifyArtefact`.

Invariant: the instructions show only for a topic that is known.

| From | Event | To |
| --- | --- | --- |
| choosing | Continue, or there is only one topic | generating, `?instructions=true` |
| generating | created | ready |
| generating | failed | choosing, with a toast |
| generating | AI refused | choosing, locked |
| generating, ready | reload | *next:* choosing. *today:* instructions with Continue disabled for good |
| ready | Continue | result |
| result | Edit, Save | result with edits held in memory |
| result | Revise | revising, then result from the server; 30 s cooldown |
| result | Approve | back to the audio screen |

## Explore and cooldowns

| Machine | Kept in | Moves |
| --- | --- | --- |
| Cooldown, one for Verify and one for Explore | localStorage, a time | active for 2 minutes |
| Reply lock | localStorage, `refine_disabled_<id>` | set when Explore opens, cleared when the reply ends or fails. *next:* also when the audio screen opens |

Invariant: the reply lock is on only while a reply can still arrive.

## Text mode

`ParticipantConversationText`.

| From | Event | To |
| --- | --- | --- |
| typing | Submit | sending; the text stays until it is accepted |
| sending | accepted | typing, emptied |
| sending | accepted with a stop, or 402 | closed to more text |
| typing | Finish | confirming |
| confirming | Finish | finishing |
| finishing | failed | confirming, with a toast |
| finishing | done | finish page |

## Participant token

`src/lib/participantToken.ts`. `none` → `held` when a conversation starts. Back to `none` when
the start page opens, the finish page is left, or the server answers
`participant.token_invalid`. Queued audio keeps its own copy, so it outlives the tab.

# Findings

## Confirmed and fixed in the next portal

Each failed as a test on an unchanged copy of today's code. Ranked by impact. Test files are
under `src/portal/next/components`.

1 and 3 were also seen in headless Chromium with a fake microphone and a stubbed API: today's
portal leaves the mic on and stops recording, the next portal does neither.

### ECHO-1086: the microphone and the screen disagree

| # | Reachable state | How | Test |
| --- | --- | --- | --- |
| 1 | The mic is on with no screen | Leave while the permission prompt is open, then allow it | `useChunkedAudioRecorder`: releases the mic when the screen closes… |
| 2 | Recording behind "Recording has stopped" | A limit arrives with the last chunk while Resume is starting | `…Audio.recorder`: does not record behind the wrap-up… |
| 3 | Not recording after a mic change | Change mic while recording; the settings promise to restart it | `…Audio.recorder`: goes on recording with the new mic… |
| 4 | Recording impossible after unplugging a mic | The cookie names the missing mic, and the error's only exit, a reload, asks for it again | `useChunkedAudioRecorder`: records with the default mic… |
| 5 | Paused with nothing that works | Change mic while Resume is starting | `…Audio.recorder`: resumes on the new mic… |
| 6 | Timers outlive the recording | Leave while recording; the closed screen can then report an interruption | `useChunkedAudioRecorder`: keeps the last chunk and reports nothing… |

Cause: closing the screen, a limit and a mic change each did part of a stop, or none of it.
Fix: each goes through `stopRecording`, which also cancels a start.

### ECHO-1087: one start makes two conversations, or loses answers

| # | Reachable state | How | Test |
| --- | --- | --- | --- |
| 7 | Two conversations from one arrival | Press Continue while `skipOnboarding` is starting | `ParticipantInitiateForm.start`: creates one conversation… |
| 8 | The typed name is gone, and the retry goes without it | Starting fails | same file: keeps the typed name… |
| 9 | Tags are sent that the picker doesn't show | Open a link with `?tags=` | same file: shows the tags the link preselected |

### ECHO-1088: dead ends after a reload

| # | Reachable state | How | Test |
| --- | --- | --- | --- |
| 10 | Explore and Verify disabled for good | Reload while Explore is replying | `…Audio.recorder`: offers Explore again… |
| 11 | Verify's Continue disabled for good | Reload the instructions | `VerifySelection`: returns to the topics… |

### ECHO-1089: a finish acts after it was called off

| # | Reachable state | How | Test |
| --- | --- | --- | --- |
| 12 | Pulled to an old conversation's finish page | Press Finish, then Back | `…Audio.recorder`: stays on the new page… |
| 13 | A failure toast during a good recording | Finish, Resume, then the first finish fails | `…Audio.recorder`: leaves a resumed recording alone… |

## Open

Found by reading. None has a failing test, so none is fixed.

| Reachable state | Where | Note |
| --- | --- | --- |
| Revise drops edits that were saved on screen | `VerifyArtefact` | Needs a question first, so new text in eight languages |
| Finish waits for good if the host closes the portal mid-recording | drainer and server | The server answers 500, so the audio is kept and retried. Needs a distinct answer from the server |
| "Reloaded successfully" when the reload failed | `VerifyArtefact` | `refetch()` resolves either way |
| The text finish modal closes with Escape while finishing, then navigates | `ParticipantConversationText` | |
| A text that fails every retry shows no error | `ParticipantConversationText` | The text itself stays |
| The old mic is tested while the new one shows | `MicrophoneCheck` | |
| A limit notice can reach another conversation, and Finish can come before the confirm | direct upload | Only when the device can't store audio |
| "Interrupted" at 0:00 after Stop | recorder | Needs two chunks in a row under 1 KB |

## Checked and not bugs

| Suspicion | Why not |
| --- | --- |
| A failed automatic start repeats without end | React Compiler keeps `navigate` stable. `ParticipantInitiateForm.start` guards it |
| Queued audio is deleted when a host closes the portal | Upload answers 500 and the only 403 is a refused token, which parks the audio |
| A wrong 403 from storage drops audio | Storage errors carry no HTTP status to the drainer |
| Two tabs store a chunk twice | `claimUpload`, and the server's repeated confirm |
