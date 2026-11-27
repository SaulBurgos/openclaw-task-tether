import { createHash } from "node:crypto";
import type { OpenClawPluginApi } from "openclaw/plugin-sdk/plugin-entry";

/** "starting" until the folder and its marker exist; only "open" tasks get the pointer. */
export type TaskStatus = "starting" | "open" | "closed";

export interface TaskRecord {
  taskId: string;
  /** Random per reservation; links name it, so a link never resolves to a later reservation of the same ID. */
  reservationId: string;
  folder: string;
  homeSessionKey: string;
  status: TaskStatus;
  createdAt: string;
  closedAt?: string;
}

export interface SessionLink {
  taskId: string;
  reservationId: string;
  /** The chat's session key in plain text, for reading the storage; nothing depends on it, and 0.1.0 rows lack it. */
  sessionKey: string;
  linkedAt: string;
  via: "command" | "spawnedBy";
  parentSessionKey?: string;
}

/** The subset of PluginStateKeyedStore<T, 2> this plugin uses. */
export interface Observation<T> { value: T | undefined; comparison: string }
export type CompareIntent<T> =
  | { operation: "update"; action: "set"; value: T }
  | { operation: "delete"; action: "delete" };
export type CompareResult<T> = { status: "applied" | "unchanged" } | { status: "conflict"; current: Observation<T> };

export interface KeyedStore<T> {
  registerIfAbsent(key: string, value: T): Promise<boolean>;
  lookup(key: string): Promise<T | undefined>;
  observe(key: string): Promise<Observation<T>>;
  compareAndApply(key: string, comparison: string, intent: CompareIntent<T>): Promise<CompareResult<T>>;
  entries(): Promise<{ key: string; value: T }[]>;
}

export interface TaskStore {
  tasks: KeyedStore<TaskRecord>;
  links: KeyedStore<SessionLink>;
}

// Store keys are SHA-256 hex, so session keys (with ":") and task IDs never
// depend on what characters the keyed store accepts. Task IDs are compared
// case-insensitively, matching the default macOS file system.
const hash = (raw: string) => createHash("sha256").update(raw).digest("hex");
export const taskKey = (taskId: string) => hash(`task:${taskId.toLowerCase()}`);
export const sessionKeyFor = (sessionKey: string) => hash(`session:${sessionKey}`);

const KNOWN_CODES = new Set([
  "EACCES", "EBUSY", "ECONFLICT", "EEXIST", "EIO", "EISDIR", "ELOOP", "ENOENT", "ENOSPC",
  "ENOTDIR", "ENOTEMPTY", "EPERM", "EROFS", "ETIMEDOUT",
]);

/** A short, value-free label for an error, safe for logs and replies: a known code, else "error". */
export function errorCode(error: unknown): string {
  const code = (error as { code?: unknown })?.code;
  return typeof code === "string" && KNOWN_CODES.has(code) ? code : "error";
}

/**
 * Applies change(current) only if the record is still what was observed.
 * change returns undefined to leave the record alone. Retries a few conflicts.
 */
export async function updateIf<T>(
  store: KeyedStore<T>, key: string, change: (current: T | undefined) => CompareIntent<T> | undefined,
): Promise<{ applied: boolean; current: T | undefined }> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const seen = await store.observe(key);
    const intent = change(seen.value);
    if (!intent) return { applied: false, current: seen.value };
    const result = await store.compareAndApply(key, seen.comparison, intent);
    if (result.status !== "conflict") return { applied: result.status === "applied", current: seen.value };
  }
  throw Object.assign(new Error("store conflict"), { code: "ECONFLICT" });
}

export function openTaskStore(api: OpenClawPluginApi): TaskStore {
  return {
    tasks: api.runtime.state.openKeyedStoreV2<TaskRecord>({ namespace: "tasks", retention: "retained" }),
    links: api.runtime.state.openKeyedStoreV2<SessionLink>({ namespace: "session-links", retention: "retained" }),
  };
}

/** The session's task, only if the link names the task's current reservation. */
export async function taskForSession(store: TaskStore, sessionKey: string): Promise<TaskRecord | undefined> {
  const link = await store.links.lookup(sessionKeyFor(sessionKey));
  if (!link) return undefined;
  const task = await store.tasks.lookup(taskKey(link.taskId));
  return task && task.reservationId === link.reservationId ? task : undefined;
}

/** Deletes the session's link if its reservation no longer exists (conditional, so a newer link is never touched). */
export async function clearStaleLink(store: TaskStore, sessionKey: string): Promise<void> {
  const lKey = sessionKeyFor(sessionKey);
  const link = await store.links.lookup(lKey);
  if (!link) return;
  const task = await store.tasks.lookup(taskKey(link.taskId));
  if (task?.reservationId === link.reservationId) return;
  await updateIf(store.links, lKey, (current) =>
    current?.reservationId === link.reservationId ? { operation: "delete", action: "delete" } : undefined);
}

export async function openTaskForSession(store: TaskStore, sessionKey: string): Promise<TaskRecord | undefined> {
  const task = await taskForSession(store, sessionKey);
  return task?.status === "open" ? task : undefined;
}
