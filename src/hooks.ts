import { pointerText } from "./pointer.js";
import { errorCode, openTaskForSession, sessionKeyFor, taskForSession, type TaskRecord, type TaskStore } from "./store.js";

export interface HookLog {
  info: (msg: string) => void;
  warn: (msg: string) => void;
}

export type AgentCtx = {
  sessionKey?: string;
  agentId?: string;
  runId?: string;
  inputProvenance?: { kind?: string; sourceTool?: string };
} | undefined;

const label = (value: string | undefined) => (value && /^[a-z_]{1,40}$/.test(value) ? value : "-");
export const originOf = (ctx: AgentCtx) => `${label(ctx?.inputProvenance?.kind)}/${label(ctx?.inputProvenance?.sourceTool)}`;

/** The spawning session and its immutable creation time (ms), from the session's entry. */
export type ParentInfo = { parent?: string; createdAt?: number };
export type ParentOf = (sessionKey: string, agentId?: string) => Promise<ParentInfo>;

interface HookDeps {
  store: () => TaskStore;
  log: HookLog;
  now: () => Date;
  parentOf: ParentOf;
}

export function createPromptHook(deps: HookDeps) {
  return async (_event: unknown, ctx: AgentCtx) => {
    const sessionKey = ctx?.sessionKey;
    if (!sessionKey) return undefined;
    try {
      const store = deps.store();
      const task = (await taskForSession(store, sessionKey)) ?? (await linkFromParent(store, deps, sessionKey, ctx?.agentId, ctx?.runId));
      if (task?.status !== "open") return undefined;
      deps.log.info(`task-tether: pointer task=${task.taskId} session=${sessionKey} run=${ctx?.runId ?? "-"} origin=${originOf(ctx)}`);
      return { appendSystemContext: pointerText(task) };
    } catch (error) {
      deps.log.warn(`task-tether: pointer lookup failed session=${sessionKey} code=${errorCode(error)}`);
      return undefined;
    }
  };
}

// OpenClaw writes the parent's key and createdAt to a spawned session's entry
// before the child runs, so this links the child on its first prompt. Only
// sessions created at or after the task join it (Y2, Z2); createdAt survives
// session-ID rotation, so a reset doesn't make an older session look new.
// If the entry read fails on the first prompt, the hook logs a warning and a
// later prompt may link the child, still only by createdAt; qualification
// requires the link on the first run.
async function linkFromParent(
  store: TaskStore, deps: HookDeps, child: string, agentId?: string, runId?: string,
): Promise<TaskRecord | undefined> {
  const { parent, createdAt } = await deps.parentOf(child, agentId);
  if (!parent || parent === child || typeof createdAt !== "number") return undefined;
  const task = await openTaskForSession(store, parent);
  if (!task || createdAt < Date.parse(task.createdAt)) return undefined;
  const linked = await store.links.registerIfAbsent(sessionKeyFor(child), {
    taskId: task.taskId, reservationId: task.reservationId, sessionKey: child, linkedAt: deps.now().toISOString(), via: "spawnedBy", parentSessionKey: parent,
  });
  if (linked) deps.log.info(`task-tether: linked session=${child} task=${task.taskId} parent=${parent} run=${runId ?? "-"} age=createdAt`);
  return taskForSession(store, child);
}
