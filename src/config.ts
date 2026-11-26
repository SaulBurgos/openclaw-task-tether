import path from "node:path";

export interface TaskFolderConfig {
  tasksDir?: string;
}

export function readConfig(raw: unknown): TaskFolderConfig {
  if (!raw || typeof raw !== "object") return {};
  const tasksDir = (raw as Record<string, unknown>).tasksDir;
  return typeof tasksDir === "string" && path.isAbsolute(tasksDir) ? { tasksDir } : {};
}

export function resolveTasksDir(config: TaskFolderConfig, agentWorkspaceDir: string): string {
  return config.tasksDir ?? path.join(agentWorkspaceDir, "work", "tasks");
}
