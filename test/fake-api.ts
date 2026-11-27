import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { OpenClawPluginApi } from "openclaw/plugin-sdk/plugin-entry";
import entry from "../src/index.js";

/**
 * In-memory stand-in for PluginStateKeyedStore<T, 2>. Every call yields first,
 * then reads and writes in one step, so concurrent calls interleave like a real
 * store. A per-key version number plays the role of the opaque comparison token.
 */
export function memoryStore<T>() {
  const data = new Map<string, T>();
  const versions = new Map<string, number>();
  let clock = 0;
  const tick = () => Promise.resolve();
  const token = (key: string) => (versions.has(key) ? `v${versions.get(key)}` : "absent");
  const put = (key: string, value: T) => { data.set(key, value); versions.set(key, ++clock); };
  const remove = (key: string) => { data.delete(key); versions.delete(key); };
  return {
    data,
    async register(key: string, value: T) { await tick(); put(key, value); },
    async registerIfAbsent(key: string, value: T) {
      await tick();
      if (data.has(key)) return false;
      put(key, value);
      return true;
    },
    async lookup(key: string) { await tick(); return data.get(key); },
    async entries() { await tick(); return [...data].map(([key, value]) => ({ key, value, createdAt: 0 })); },
    async observe(key: string) { await tick(); return { value: data.get(key), comparison: token(key) }; },
    async compareAndApply(
      key: string,
      comparison: string,
      intent: { operation: string; action: "set"; value: T } | { operation: string; action: "delete" | "keep" },
    ) {
      await tick();
      if (token(key) !== comparison) return { status: "conflict" as const, current: { value: data.get(key), comparison: token(key) } };
      if (intent.action === "set") { put(key, intent.value); return { status: "applied" as const }; }
      if (intent.action === "delete") { if (!data.has(key)) return { status: "unchanged" as const }; remove(key); return { status: "applied" as const }; }
      return { status: "unchanged" as const };
    },
  };
}

type Store = ReturnType<typeof memoryStore<unknown>>;
export type FakeSessionEntry = { spawnedBy?: string; createdAt?: number; sessionStartedAt?: number };

export const agentOf = (sessionKey: string | undefined) => sessionKey?.split(":")[1];

export function createFakeApi(opts: { workspaceRoot: string; pluginConfig?: Record<string, unknown> }) {
  const stores = new Map<string, Store>();
  const sessions = new Map<string, FakeSessionEntry>();
  const hooks = new Map<string, { handler: (...a: any[]) => any; options?: unknown }>();
  const logs: string[] = [];
  let command: any;
  const api = {
    pluginConfig: opts.pluginConfig ?? {},
    logger: {
      info: (msg: string) => { logs.push(msg); },
      warn: (msg: string) => { logs.push(`WARN ${msg}`); },
      error: (msg: string) => { logs.push(`ERROR ${msg}`); },
      debug: () => {},
    },
    runtime: {
      state: {
        openKeyedStoreV2: ({ namespace }: { namespace: string }) => {
          if (!stores.has(namespace)) stores.set(namespace, memoryStore());
          return stores.get(namespace);
        },
      },
      agent: {
        resolveAgentWorkspaceDir: (_cfg: unknown, agentId: string) => path.join(opts.workspaceRoot, agentId),
        session: {
          // Like the real store, an entry is found only under its own agent.
          getSessionEntryAsync: async ({ sessionKey, agentId }: { sessionKey: string; agentId?: string }) =>
            agentId === agentOf(sessionKey) ? sessions.get(sessionKey) : undefined,
        },
      },
    },
    registerCommand: (def: unknown) => { command = def; },
    on: (name: string, handler: (...a: any[]) => any, options?: unknown) => { hooks.set(name, { handler, options }); },
  };
  return {
    api: api as unknown as OpenClawPluginApi,
    stores,
    sessions,
    hooks,
    logs,
    command: () => command as { name: string; handler: (ctx: any) => Promise<{ text: string }> },
  };
}

export function commandCtx(sessionKey: string | undefined, args: string, agentId = "lead") {
  return { sessionKey, agentId, args, commandBody: `/tasktether ${args}`.trim(), config: {}, channel: "webchat", isAuthorizedSender: true };
}

/** A registered plugin over a fresh temp workspace, shared by every test file. */
export function setup(pluginConfig?: Record<string, unknown>) {
  const root = mkdtempSync(path.join(tmpdir(), "task-tether-"));
  const fake = createFakeApi({ workspaceRoot: root, pluginConfig });
  entry.register(fake.api);
  const run = (sessionKey: string | undefined, args: string) => fake.command().handler(commandCtx(sessionKey, args));
  const folder = (id: string) => path.join(root, "lead", "work", "tasks", id);
  const prompt = (sessionKey: string | undefined, runId = "run-1", inputProvenance?: { kind: string; sourceTool?: string }) =>
    fake.hooks.get("before_prompt_build")!.handler(
      { prompt: "hi", messages: [] },
      { sessionKey, agentId: agentOf(sessionKey), runId, ...(inputProvenance ? { inputProvenance } : {}) },
    );
  return { root, fake, run, folder, prompt };
}

/** A command and prompt hook over shared in-memory stores, with an injectable folder step. */
export function commandHarness(ensureFolder: (task: any) => Promise<string | undefined>, tasksDir: string) {
  // Imported lazily so this helper adds no import-order coupling for other tests.
  return Promise.all([import("../src/task-command.js"), import("../src/hooks.js")]).then(([cmd, hooks]) => {
    const store = { tasks: memoryStore(), links: memoryStore() } as any;
    const command = cmd.createTaskCommand({
      store: () => store,
      config: () => ({ tasksDir }),
      resolveWorkspace: () => "/unused",
      ensureFolder,
      now: () => new Date(),
      newId: () => randomUUID(),
    });
    const prompt = hooks.createPromptHook({
      store: () => store, log: { info: () => {}, warn: () => {} }, now: () => new Date(), parentOf: async () => ({}),
    } as any);
    const run = (sessionKey: string, args: string) => command.handler(commandCtx(sessionKey, args) as any) as Promise<{ text: string }>;
    return { store, run, prompt: (sessionKey: string) => prompt({}, { sessionKey }) };
  });
}
