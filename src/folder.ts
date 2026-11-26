import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { link as fsLink, lstat, mkdir, open, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { TaskRecord } from "./store.js";

const MARKER = ".task-tether.json";
const code = (error: unknown) => (error as NodeJS.ErrnoException)?.code;
// Temporary marker files carry the reservation ID, so only this reservation's
// leftovers count as "ours"; any other entry makes the folder foreign.
const tmpPrefix = (task: TaskRecord) => `.task-tether.${task.reservationId}.`;

/** File operations the folder step uses; tests replace them to inject failures. */
export interface FolderFs {
  link: (from: string, to: string) => Promise<void>;
  readFile: (file: string) => Promise<string>;
}
// Opens the marker without following a symlink and reads it only if the
// opened descriptor is a regular file, so a marker swapped for a symlink
// between checks is still refused (ELOOP).
async function readMarkerFile(file: string): Promise<string> {
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    if (!(await handle.stat()).isFile()) throw Object.assign(new Error("marker is not a regular file"), { code: "ELOOP" });
    return await handle.readFile("utf8");
  } finally {
    await handle.close();
  }
}
const realFs: FolderFs = { link: fsLink, readFile: readMarkerFile };

/**
 * absent | empty | ours | foreign. Access and I/O errors are thrown, not treated as foreign,
 * so the command reports them and keeps its state for a retry.
 */
async function folderState(task: TaskRecord, fs: FolderFs): Promise<"absent" | "empty" | "ours" | "foreign"> {
  let info;
  try {
    info = await lstat(task.folder);
  } catch (error) {
    if (code(error) === "ENOENT") return "absent";
    throw error;
  }
  if (!info.isDirectory()) return "foreign"; // a symlink or a file
  const names = await readdir(task.folder);
  if (names.includes(MARKER)) {
    const markerPath = path.join(task.folder, MARKER);
    if (!(await lstat(markerPath)).isFile()) return "foreign"; // a symlinked or special marker
    let text: string;
    try {
      text = await fs.readFile(markerPath);
    } catch (error) {
      if (code(error) === "ELOOP") return "foreign"; // replaced by a symlink after the lstat
      throw error;
    }
    let marker: unknown;
    try {
      marker = JSON.parse(text);
    } catch {
      return "foreign"; // the marker is published whole, so unparseable means not ours
    }
    if (!marker || typeof marker !== "object" || Array.isArray(marker)) return "foreign"; // e.g. null
    const m = marker as Record<string, unknown>;
    return m.taskId === task.taskId && m.homeSessionKey === task.homeSessionKey && m.reservationId === task.reservationId
      ? "ours"
      : "foreign";
  }
  const prefix = tmpPrefix(task);
  return names.every((name) => name.startsWith(prefix)) ? "empty" : "foreign";
}

// Writes the complete marker under a temporary name, then hard-links it into
// place: the link either creates the marker whole or fails because one exists.
async function writeMarker(task: TaskRecord, fs: FolderFs): Promise<void> {
  const tmp = path.join(task.folder, `${tmpPrefix(task)}${randomUUID()}.tmp`);
  const marker = { taskId: task.taskId, reservationId: task.reservationId, homeSessionKey: task.homeSessionKey, createdAt: task.createdAt };
  await writeFile(tmp, `${JSON.stringify(marker)}\n`, { flag: "wx" });
  try {
    await fs.link(tmp, path.join(task.folder, MARKER));
  } catch (error) {
    if (code(error) !== "EEXIST") throw error;
  } finally {
    await rm(tmp, { force: true });
  }
}

/**
 * Makes sure the task folder is a real directory carrying this reservation's marker.
 * An existing empty folder is adopted; anything else that exists is refused.
 * Concurrent calls for the same reservation converge. Returns an error message, or undefined on success.
 */
export async function ensureTaskFolder(task: TaskRecord, fs: FolderFs = realFs): Promise<string | undefined> {
  let state = await folderState(task, fs);
  if (state === "absent") {
    await mkdir(path.dirname(task.folder), { recursive: true });
    try {
      await mkdir(task.folder);
    } catch (error) {
      if (code(error) !== "EEXIST") throw error;
    }
    state = await folderState(task, fs);
  }
  if (state === "empty") {
    await writeMarker(task, fs);
    state = await folderState(task, fs);
  }
  return state === "ours"
    ? undefined
    : `Folder ${task.folder} already exists and wasn't created by /tasktether for this task. Rename or remove it, or use another ID.`;
}
