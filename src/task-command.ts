import path from "node:path";
import type { OpenClawPluginApi, PluginCommandContext } from "openclaw/plugin-sdk/plugin-entry";
import { resolveTasksDir, type TaskFolderConfig } from "./config.js";
import {
  clearStaleLink, errorCode, sessionKeyFor, taskForSession, taskKey, updateIf, type TaskRecord, type TaskStore,
} from "./store.js";
import { isValidTaskId } from "./task-id.js";

type CommandDefinition = Parameters<OpenClawPluginApi["registerCommand"]>[0];

export interface TaskCommandDeps {
  store: () => TaskStore;
  config: () => TaskFolderConfig;
  resolveWorkspace: (config: PluginCommandContext["config"], agentId: string) => string;
  ensureFolder: (task: TaskRecord) => Promise<string | undefined>;
  now: () => Date;
  newId: () => string;
}

const USAGE = "Use /tasktether <ID> to start a task in this chat, /tasktether to show it, or /tasktether close to close it.";
const oneTask = (current: string, id: string) =>
  `This chat is already on task ${current}. One task per chat: open a new chat for ${id}.`;
const closedTask = (id: string) => `Task ${id} is closed. Reopening isn't supported; use a new ID.`;
const started = (task: TaskRecord) =>
  ({ text: `Task ${task.taskId} started in this chat. Folder: ${task.folder}. Every turn here, and in sessions started from here, will point to it.` });

export function createTaskCommand(deps: TaskCommandDeps): CommandDefinition {
  return {
    name: "tasktether",
    description: "Link this chat to a task folder: /tasktether <ID>, /tasktether, /tasktether close.",
    acceptsArgs: true,
    handler: async (ctx) => {
      const args = (ctx.args ?? "").trim();
      const sessionKey = ctx.sessionKey;
      if (!sessionKey) return { text: "This chat has no session key, so /tasktether can't link it." };
      try {
        if (args === "") return await show(deps.store(), sessionKey);
        if (args.toLowerCase() === "close") return await close(deps, sessionKey);
        const [sub, purgeId] = args.split(/\s+/, 2);
        if (sub.toLowerCase() === "purge" && purgeId) return await purge(deps, purgeId);
        return await start(deps, ctx, sessionKey, args);
      } catch (error) {
        return { text: `/tasktether failed (${errorCode(error)}). Run the same command again; it resumes where it stopped.` };
      }
    },
  };
}

async function show(store: TaskStore, sessionKey: string) {
  const task = await taskForSession(store, sessionKey);
  if (!task) return { text: `No task in this chat. ${USAGE}` };
  if (task.status === "starting") return { text: `Task ${task.taskId} is still starting. Run /tasktether ${task.taskId} to finish it.` };
  if (task.status === "closed") return { text: `This chat's task ${task.taskId} is closed. Folder: ${task.folder}` };
  return { text: `This chat is on task ${task.taskId}. Folder: ${task.folder}` };
}

/** Removes a reservation only if it is still this chat's, still "starting", and still the same reservation. */
function releaseTask(store: TaskStore, tKey: string, sessionKey: string, reservationId: string) {
  return updateIf(store.tasks, tKey, (task) =>
    task?.status === "starting" && task.homeSessionKey === sessionKey && task.reservationId === reservationId
      ? { operation: "delete", action: "delete" }
      : undefined);
}

/** Removes this chat's link only if it still names the given reservation. */
function releaseLink(store: TaskStore, lKey: string, reservationId: string) {
  return updateIf(store.links, lKey, (link) =>
    link?.reservationId === reservationId ? { operation: "delete", action: "delete" } : undefined);
}

async function start(deps: TaskCommandDeps, ctx: PluginCommandContext, sessionKey: string, id: string) {
  if (!isValidTaskId(id)) {
    return { text: `"${id}" isn't a valid task ID. Use 1–64 letters, digits, dots, dashes or underscores, starting with a letter or digit; "close" is reserved.` };
  }
  const store = deps.store();
  const tKey = taskKey(id);
  const lKey = sessionKeyFor(sessionKey);
  await clearStaleLink(store, sessionKey);
  let task = await taskForSession(store, sessionKey);

  if (task) {
    if (task.status === "closed") return { text: `This chat was used for task ${task.taskId}, which is closed. Open a new chat for ${id}.` };
    if (taskKey(task.taskId) !== tKey) return { text: oneTask(task.taskId, id) };
    if (task.status === "open") return { text: `This chat is already on task ${task.taskId}. Folder: ${task.folder}` };
    // This chat's own "starting" reservation: finish it below.
  } else {
    if (!ctx.agentId) return { text: "This chat has no agent, so /tasktether can't choose a task folder." };
    const folder = path.join(resolveTasksDir(deps.config(), deps.resolveWorkspace(ctx.config, ctx.agentId)), id);
    const fresh: TaskRecord = {
      taskId: id, reservationId: deps.newId(), folder, homeSessionKey: sessionKey, status: "starting", createdAt: deps.now().toISOString(),
    };

    // 1. Reserve the ID. A lost reservation is fine only if this chat owns it (a retry whose link was lost).
    const reserved = await store.tasks.registerIfAbsent(tKey, fresh);
    task = reserved ? fresh : await store.tasks.lookup(tKey);
    if (!task) return { text: `Task ${id} changed while starting. Run /tasktether ${id} again.` };
    if (task.status === "closed") return { text: closedTask(task.taskId) };
    if (task.homeSessionKey !== sessionKey) return { text: `Task ${task.taskId} already belongs to another chat.` };

    // 2. Claim the chat for this reservation. If another start won, release this chat's own reservation.
    const link = { taskId: task.taskId, reservationId: task.reservationId, sessionKey, linkedAt: deps.now().toISOString(), via: "command" as const };
    if (!(await store.links.registerIfAbsent(lKey, link))) {
      const winner = await taskForSession(store, sessionKey);
      if (!winner || winner.reservationId !== task.reservationId) {
        await releaseTask(store, tKey, sessionKey, task.reservationId);
        return { text: winner ? oneTask(winner.taskId, id) : `This chat changed while starting. Run /tasktether ${id} again.` };
      }
    }
    if (task.status === "open") return started(task); // an earlier start finished; only its link was lost
  }

  // 3. Create the folder. On a foreign folder, release the reservation first; release the link only
  //    if that applied or the reservation is gone. A task closed meanwhile keeps its link.
  const folderError = await deps.ensureFolder(task);
  if (folderError) {
    const released = await releaseTask(store, tKey, sessionKey, task.reservationId);
    if (released.applied || released.current?.reservationId !== task.reservationId) {
      await releaseLink(store, lKey, task.reservationId);
      return { text: folderError };
    }
    if (released.current?.status === "closed") return { text: `${folderError} Task ${id} was also closed meanwhile.` };
    return { text: `${folderError} Run /tasktether ${id} again after fixing the folder.` };
  }

  // 4. Open the task only if it is still this chat's "starting" reservation (a close may have happened meanwhile).
  const opened = await updateIf(store.tasks, tKey, (current) =>
    current?.status === "starting" && current.homeSessionKey === sessionKey && current.reservationId === task.reservationId
      ? { operation: "update", action: "set", value: { ...current, status: "open" as const } }
      : undefined);
  if (opened.applied) return started(task);
  if (opened.current?.reservationId === task.reservationId && opened.current.status === "open") return started(opened.current);
  if (opened.current?.reservationId === task.reservationId && opened.current.status === "closed") {
    return { text: `Task ${id} was closed while it was starting. Use a new ID.` };
  }
  return { text: `Task ${id} changed while starting. Run /tasktether ${id} again.` };
}

async function close(deps: TaskCommandDeps, sessionKey: string) {
  const store = deps.store();
  const task = await taskForSession(store, sessionKey);
  if (!task) return { text: `No task in this chat. ${USAGE}` };
  const closedAt = deps.now().toISOString();
  const result = await updateIf(store.tasks, taskKey(task.taskId), (current) =>
    current && current.reservationId === task.reservationId && current.status !== "closed"
      ? { operation: "update", action: "set", value: { ...current, status: "closed" as const, closedAt } }
      : undefined);
  if (!result.applied) return { text: `Task ${task.taskId} is already closed.` };
  return { text: `Task ${task.taskId} closed. Its sessions no longer get the task pointer. Folder kept: ${task.folder}` };
}

/** Removes a closed task's link rows, then its record. The folder is never touched. Safe to rerun. */
async function purge(deps: TaskCommandDeps, id: string) {
  const store = deps.store();
  const tKey = taskKey(id);
  const task = await store.tasks.lookup(tKey);
  if (!task) return { text: `No task ${id} in storage.` };
  if (task.status !== "closed") return { text: `Task ${task.taskId} is ${task.status}. Close it first with /tasktether close.` };

  // 1. Remove every link row of this reservation (conditionally, one by one).
  let removed = 0;
  for (const entry of await store.links.entries()) {
    if (entry.value?.reservationId !== task.reservationId) continue;
    const result = await updateIf(store.links, entry.key, (link) =>
      link?.reservationId === task.reservationId ? { operation: "delete", action: "delete" } : undefined);
    if (result.applied) removed += 1;
  }
  // 2. Remove the task record last, only if it is still this closed reservation.
  await updateIf(store.tasks, tKey, (current) =>
    current?.reservationId === task.reservationId && current.status === "closed"
      ? { operation: "delete", action: "delete" }
      : undefined);
  return { text: `Task ${task.taskId} purged: removed its record and ${removed} link${removed === 1 ? "" : "s"}. Folder kept: ${task.folder}. Delete it by hand if you no longer need it.` };
}
