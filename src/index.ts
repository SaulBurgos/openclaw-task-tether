import { randomUUID } from "node:crypto";
import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";
import { readConfig } from "./config.js";
import { ensureTaskFolder } from "./folder.js";
import { createPromptHook } from "./hooks.js";
import { openTaskStore, type TaskStore } from "./store.js";
import { createTaskCommand } from "./task-command.js";

export default definePluginEntry({
  id: "task-tether",
  name: "Task Tether",
  description: "Links a chat and the sessions it spawns to a task folder, and points every turn to it.",
  register(api) {
    let store: TaskStore | undefined;
    const getStore = () => (store ??= openTaskStore(api));
    const log = { info: (msg: string) => api.logger.info(msg), warn: (msg: string) => api.logger.warn(msg) };

    api.registerCommand(createTaskCommand({
      store: getStore,
      config: () => readConfig(api.pluginConfig),
      resolveWorkspace: (cfg, agentId) => api.runtime.agent.resolveAgentWorkspaceDir(cfg, agentId),
      ensureFolder: (task) => ensureTaskFolder(task),
      now: () => new Date(),
      newId: () => randomUUID(),
    }));
    api.on("before_prompt_build", createPromptHook({ store: getStore, log }));
  },
});
