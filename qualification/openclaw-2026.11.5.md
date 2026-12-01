# Qualification — OpenClaw 2026.11.5

- **Build:** openclaw-task-tether-0.1.0.tgz, SHA-256 e9bf2e5e663a38be91dffce90e07004f6d75ccb730cd6c1f2407e4a93539e7b9
- **Date:** 2026-11-26, with Saul at the Control UI. Tokens and config values are not recorded.


- **Install (5.1–5.2, Saul "Yes, install"):** preflight clean (no active sessions; plugin absent in registry, Gateway and config; tarball hash OK); private config backup taken; installed 0.1.0; INSPECT OK, PRESENT, ACTIVE, READY, config outside the entry SAME.
- **QA tasks:** a probe task and a QA task, each started in its own Lead chat.

| Row | Check | Result | Evidence |
| --- | --- | --- | --- |
| 0 | Probe chat start + turn | pass | folder and marker created; pointer lines logged |
| 1 | QA chat start + turn | pass | marker names the QA chat; pointer lines logged |
| 2 | Control UI token A | pass | answer matched the file; pointer logged for the run |
| 3 | CLI token B (`openclaw agent`) | pass | answer matched the file; pointer logged for the run |
| 4 | `/reset` then token C | pass | link survived; answer matched the file; pointer logged; a new Codex thread file was created |
| 5 | Visible child token D | pass (second try) | `linked` and first pointer in the same run, `age=createdAt`; child's first reply matched the file; entry `spawnedBy` names the QA chat, `createdVia=spawn` |
| 6 | Wake | pass | Lead pointer on `announce:requester-settle:…` runs, origin `inter_session/subagent_settle` |
| 7 | Hidden child token F | pass | hidden subagent session linked and pointed in the same run; reply matched the file |
| 8 | Unlinked chat | pass | a new unlinked chat's turn logged 0 pointer lines, bracketed by probe lines |
| 9 | Close | pass | `/tasktether close` replied closed; QA chat and Planner child turns after close: 0 lines (child answered "no task folder"); probe lines bracket them; `/tasktether` shows closed; folder kept with all files |
| 10 | Warnings | pass | 0 `failed` lines |

- **Learnings:**
  1. A plugin command reply never reaches the model; the pointer first appears on the chat's next agent turn.
  2. The hook runs twice per turn: two pointer lines per turn with the same run ID.
  3. Control UI and CLI turns carry no input origin (`origin=-/-`), not `external_user` as the plan expected.
  4. `/reset` keeps the session key (the URL id) and changes the session and Codex thread; links keyed by session key survive.
  5. Matching Codex threads by searching rollout text is unreliable: a later thread mentions earlier files after Lead lists the folder. Use the rollout files' creation times instead.
  6. Lead may start a specialist with `sessions_create` (independent, `createdVia: operator`, no `spawnedBy`); such a session doesn't join the task and isn't nested in the sidebar. Plugin behaves as designed; plan 07 r5 must require `sessions_spawn` (Saul: "correct").
  7. A specialist asked by another agent for a token may decline to share it (Planner rule), independent of the plugin.
  8. `sessions_spawn` does mark the child's first turn: origin `inter_session/sessions_spawn` (r2's code-trace claim was wrong; no design change).
  9. Wakes in 2026.11.5 are `inter_session/subagent_settle` with `announce:requester-settle:…` run IDs (plan expected `subagent_announce`).
  10. Hidden (`runtime: "subagent"`) children are linked and pointed on their first run: hidden spawns qualified.
  11. Install of a local or packed plugin needs `--accept-capabilities` (found in Phase 1).
- **Learning 12:** a turn that only says "hello" proves a turn ran but not what the agent knows; checks should ask a question whose answer needs the pointer (Saul).
- **Result:** all checklist rows passed. Task Tether 0.1.0 is qualified on OpenClaw 2026.11.5 on the test Gateway, including hidden spawns.

## Upgrade to 0.1.1 (2026-11-27)

- **Build:** openclaw-task-tether-0.1.1.tgz, SHA-256 f4791284e33cecd219323b9ea76a610c9098826f6581ef03b8d71790d3580cf9.
- **Install:** no session active in the last 30 minutes; private backup taken; config unchanged since backup; installed and reloaded; INSPECT OK; registry PRESENT; Gateway ACTIVE at version 0.1.1; entry READY; config file identical to the backup (the upgrade changed no config).
- **New row:** `/tasktether` with a new QA ID in a new Lead chat; Lead named the task and listed the folder; its link row stores `sessionKey`.
- **Old rows:** the four 0.1.0 link rows have no `sessionKey`; the probe chat, linked under 0.1.0, still gets the pointer and Lead names its task.

## Learnings from the upgrade and close-out (2026-11-27)

- Upgrading with `plugins install npm-pack:<new tgz> --force --accept-capabilities` keeps the config entry; the config file stayed byte-identical.
- Stored data lives in `state/openclaw.sqlite`, table `plugin_state_entries`, namespaces `@retained.tasks` and `@retained.session-links`; readable with `sqlite3 -readonly`.
- Fields added to stored rows appear only on new rows; old rows keep working when nothing depends on the field.
- All three QA tasks were closed with `/tasktether close`; their folders are kept.

## Upgrade to 0.2.0 and purge (2026-11-27)

- **Build:** openclaw-task-tether-0.2.0.tgz, SHA-256 e3dbb7c856da0463ef127ecfa4f1469e695f68dbd8dcbba694c0342f704a56dd.
- **Install:** private backup; config unchanged since backup; installed and reloaded; INSPECT OK; registry PRESENT; Gateway ACTIVE at 0.2.0; entry READY; config identical to the backup. The recent-activity check showed two of Saul's own QA chats; no ticket was active.
- **Purge:** from the probe chat, `/tasktether purge` of the three closed QA tasks replied "removed its record and 3 links" for the QA task (home chat, visible and hidden Planner), "1 link" for the probe and "1 link" for the 0.1.1 QA task. The plugin's storage now holds 0 task-tether rows; all three folders are kept.
