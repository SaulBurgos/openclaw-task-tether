import { pointerText } from "./pointer.js";
import { errorCode, taskForSession, type TaskStore } from "./store.js";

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

export function createPromptHook(deps: { store: () => TaskStore; log: HookLog }) {
  return async (_event: unknown, ctx: AgentCtx) => {
    const sessionKey = ctx?.sessionKey;
    if (!sessionKey) return undefined;
    try {
      const task = await taskForSession(deps.store(), sessionKey);
      if (task?.status !== "open") return undefined;
      deps.log.info(`task-tether: pointer task=${task.taskId} session=${sessionKey} run=${ctx?.runId ?? "-"} origin=${originOf(ctx)}`);
      return { appendSystemContext: pointerText(task) };
    } catch (error) {
      deps.log.warn(`task-tether: pointer lookup failed session=${sessionKey} code=${errorCode(error)}`);
      return undefined;
    }
  };
}
