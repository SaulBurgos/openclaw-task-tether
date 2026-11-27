import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { link } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { ensureTaskFolder } from "../src/folder.js";
import { sessionKeyFor, taskKey } from "../src/store.js";
import { commandHarness, setup } from "./fake-api.js";

const LEAD = "agent:lead:dashboard:aaa";
const OTHER = "agent:lead:dashboard:bbb";
const readMarker = (folder: string) => JSON.parse(readFileSync(path.join(folder, ".task-tether.json"), "utf8"));

describe("/tasktether", () => {
  let t: ReturnType<typeof setup>;
  beforeEach(() => { t = setup(); });

  it("starts a task, creates its folder with a marker and links the chat", async () => {
    const reply = await t.run(LEAD, "PROT-123");
    expect(reply.text).toContain("Task PROT-123 started");
    expect(reply.text).toContain(t.folder("PROT-123"));
    expect(readMarker(t.folder("PROT-123"))).toMatchObject({ taskId: "PROT-123", homeSessionKey: LEAD });
    expect((await t.run(LEAD, "")).text).toContain("This chat is on task PROT-123");
    expect(t.fake.stores.get("session-links")!.data.get(sessionKeyFor(LEAD))).toMatchObject({ sessionKey: LEAD, via: "command" });
  });

  it("keeps working with a 0.1.0 link row that has no sessionKey", async () => {
    await t.run(LEAD, "PROT-24");
    const links = t.fake.stores.get("session-links")!.data;
    const { sessionKey: _dropped, ...oldRow } = links.get(sessionKeyFor(LEAD)) as Record<string, unknown>;
    links.set(sessionKeyFor(LEAD), oldRow);
    expect((await t.run(LEAD, "")).text).toContain("This chat is on task PROT-24");
    expect((await t.prompt(LEAD)).appendSystemContext).toContain("Task: PROT-24.");
    expect((await t.run(LEAD, "close")).text).toContain("Task PROT-24 closed");
  });

  it("refuses a second task in the same chat", async () => {
    await t.run(LEAD, "PROT-123");
    expect((await t.run(LEAD, "PROT-999")).text).toContain("already on task PROT-123");
    expect(existsSync(t.folder("PROT-999"))).toBe(false);
  });

  it("answers the same ID, in any letter case, in the same chat without error", async () => {
    await t.run(LEAD, "PROT-123");
    expect((await t.run(LEAD, "PROT-123")).text).toContain("already on task PROT-123");
    expect((await t.run(LEAD, "prot-123")).text).toContain("already on task PROT-123");
  });

  it("refuses an ID, in any letter case, that another chat already started", async () => {
    await t.run(LEAD, "PROT-123");
    expect((await t.run(OTHER, "PROT-123")).text).toContain("already belongs to another chat");
    expect((await t.run(OTHER, "prot-123")).text).toContain("already belongs to another chat");
    expect((await t.run(OTHER, "")).text).toContain("No task in this chat");
  });

  it("refuses a non-empty folder it didn't create and leaves nothing linked or reserved", async () => {
    mkdirSync(t.folder("PROT-8"), { recursive: true });
    writeFileSync(path.join(t.folder("PROT-8"), "notes.md"), "someone else's\n");
    expect((await t.run(LEAD, "PROT-8")).text).toContain("wasn't created by /tasktether");
    expect((await t.run(LEAD, "")).text).toContain("No task in this chat");
    expect(t.fake.stores.get("tasks")!.data.size).toBe(0);
    expect((await t.run(LEAD, "PROT-9")).text).toContain("Task PROT-9 started");
  });

  it("refuses a symlink in place of the folder", async () => {
    const elsewhere = mkdtempSync(path.join(tmpdir(), "task-tether-target-"));
    mkdirSync(path.dirname(t.folder("PROT-12")), { recursive: true });
    symlinkSync(elsewhere, t.folder("PROT-12"));
    expect((await t.run(LEAD, "PROT-12")).text).toContain("wasn't created by /tasktether");
    expect(existsSync(path.join(elsewhere, ".task-tether.json"))).toBe(false);
  });

  it("refuses a symlinked marker", async () => {
    const elsewhere = mkdtempSync(path.join(tmpdir(), "task-tether-marker-"));
    writeFileSync(path.join(elsewhere, "m.json"), "{}\n");
    mkdirSync(t.folder("PROT-16"), { recursive: true });
    symlinkSync(path.join(elsewhere, "m.json"), path.join(t.folder("PROT-16"), ".task-tether.json"));
    expect((await t.run(LEAD, "PROT-16")).text).toContain("wasn't created by /tasktether");
    expect((await t.run(LEAD, "")).text).toContain("No task in this chat");
  });

  it("refuses a folder whose marker is null, and lets the chat start another task", async () => {
    mkdirSync(t.folder("PROT-22"), { recursive: true });
    writeFileSync(path.join(t.folder("PROT-22"), ".task-tether.json"), "null\n");
    expect((await t.run(LEAD, "PROT-22")).text).toContain("wasn't created by /tasktether");
    expect((await t.run(LEAD, "PROT-22")).text).toContain("wasn't created by /tasktether"); // a retry gives the same answer, not a stuck "starting"
    expect((await t.run(LEAD, "PROT-23")).text).toContain("Task PROT-23 started");
  });

  it("never resolves a stale link to a later reservation, and lets the chat start again", async () => {
    await t.run(LEAD, "PROT-17");
    const tasks = t.fake.stores.get("tasks")!.data;
    tasks.delete(taskKey("PROT-17"));                          // the reservation is gone; LEAD's link is left behind
    rmSync(t.folder("PROT-17"), { recursive: true });
    expect((await t.run(OTHER, "PROT-17")).text).toContain("Task PROT-17 started");
    expect((await t.run(LEAD, "")).text).toContain("No task in this chat");
    expect((await t.run(LEAD, "PROT-18")).text).toContain("Task PROT-18 started");
  });

  it("adopts an empty folder", async () => {
    mkdirSync(t.folder("PROT-10"), { recursive: true });
    expect((await t.run(LEAD, "PROT-10")).text).toContain("Task PROT-10 started");
    expect(readMarker(t.folder("PROT-10")).taskId).toBe("PROT-10");
  });

  it("keeps one task per chat when two starts race in the same chat", async () => {
    const replies = await Promise.all([t.run(LEAD, "PROT-1"), t.run(LEAD, "PROT-2")]);
    expect(replies.filter((r) => r.text.includes("started"))).toHaveLength(1);
    expect(t.fake.stores.get("tasks")!.data.size).toBe(1);
    expect(t.fake.stores.get("session-links")!.data.size).toBe(1);
  });

  it("gives an ID to only one chat when two chats race", async () => {
    const replies = await Promise.all([t.run(LEAD, "PROT-4"), t.run(OTHER, "PROT-4")]);
    expect(replies.filter((r) => r.text.includes("started"))).toHaveLength(1);
    expect(replies.filter((r) => r.text.includes("another chat"))).toHaveLength(1);
  });

  it("converges when the same ID races in the same chat", async () => {
    const replies = await Promise.all([t.run(LEAD, "PROT-6"), t.run(LEAD, "PROT-6")]);
    for (const r of replies) expect(r.text).not.toMatch(/another chat|wasn't created|failed/);
    expect((await t.run(LEAD, "")).text).toContain("This chat is on task PROT-6");
    expect(readMarker(t.folder("PROT-6")).homeSessionKey).toBe(LEAD);
  });

  it("rejects unsafe IDs and creates nothing", async () => {
    for (const bad of ["../x", ".hidden", "a b", "x".repeat(65), "close/x"]) {
      expect((await t.run(LEAD, bad)).text).toContain("isn't a valid task ID");
    }
    expect(existsSync(path.join(t.root, "lead", "work", "tasks"))).toBe(false);
  });

  it("reports when the chat has no session key", async () => {
    expect((await t.run(undefined, "PROT-1")).text).toContain("can't link");
  });

  it("uses tasksDir when configured", async () => {
    const custom = mkdtempSync(path.join(tmpdir(), "task-tether-custom-"));
    const c = setup({ tasksDir: custom });
    await c.run(LEAD, "PROT-7");
    expect(existsSync(path.join(custom, "PROT-7", ".task-tether.json"))).toBe(true);
  });

  it("completes a start whose link write was lost (retry is idempotent)", async () => {
    await t.run(LEAD, "PROT-5");
    t.fake.stores.get("session-links")!.data.delete(sessionKeyFor(LEAD));
    expect((await t.run(LEAD, "PROT-5")).text).toContain("Task PROT-5 started");
    expect((await t.run(LEAD, "")).text).toContain("This chat is on task PROT-5");
  });
});

describe("/tasktether when the folder step fails", () => {
  it("stays starting with no pointer when the marker can't be published, then a retry finishes it", async () => {
    const tasksDir = mkdtempSync(path.join(tmpdir(), "task-tether-fail-"));
    let failNext = true;
    const h = await commandHarness((task) => ensureTaskFolder(task, {
      link: async (from: string, to: string) => {
        if (failNext) { failNext = false; throw Object.assign(new Error("disk"), { code: "EIO" }); }
        return link(from, to);
      },
      readFile: (file: string) => readFile(file, "utf8"),
    }), tasksDir);

    expect((await h.run(LEAD, "PROT-11")).text).toContain("failed (EIO)");
    expect((await h.run(LEAD, "")).text).toContain("still starting");
    expect(await h.prompt(LEAD)).toBeUndefined();
    expect((await h.run(LEAD, "PROT-11")).text).toContain("Task PROT-11 started");
    expect((await h.prompt(LEAD))?.appendSystemContext).toContain("Task: PROT-11.");
  });

  it("keeps state when the marker can't be read, then a retry finishes it", async () => {
    const tasksDir = mkdtempSync(path.join(tmpdir(), "task-tether-read-"));
    let failNext = true;
    const h = await commandHarness((task) => ensureTaskFolder(task, {
      link,
      readFile: async (file: string) => {
        if (failNext) { failNext = false; throw Object.assign(new Error("disk"), { code: "EIO" }); }
        return readFile(file, "utf8");
      },
    }), tasksDir);

    expect((await h.run(LEAD, "PROT-19")).text).toContain("failed (EIO)");
    expect((await h.run(LEAD, "")).text).toContain("still starting");
    expect((await h.run(LEAD, "PROT-19")).text).toContain("Task PROT-19 started");
  });

  it("releases a retry that meets a foreign folder, so another ID works", async () => {
    const tasksDir = mkdtempSync(path.join(tmpdir(), "task-tether-retry-"));
    let failNext = true;
    const h = await commandHarness(async (task) => {
      if (failNext) { failNext = false; throw Object.assign(new Error("disk"), { code: "EIO" }); }
      return ensureTaskFolder(task);
    }, tasksDir);
    await h.run(LEAD, "PROT-13");                              // fails, stays starting
    mkdirSync(path.join(tasksDir, "PROT-13"));
    writeFileSync(path.join(tasksDir, "PROT-13", "x.md"), "x\n"); // someone else's folder appears
    expect((await h.run(LEAD, "PROT-13")).text).toContain("wasn't created by /tasktether");
    expect((await h.run(LEAD, "")).text).toContain("No task in this chat");
    expect((await h.run(LEAD, "PROT-14")).text).toContain("Task PROT-14 started");
  });
});

describe("/tasktether close", () => {
  const CHILD = "agent:planner:dashboard:ccc";
  let t: ReturnType<typeof setup>;
  beforeEach(() => { t = setup(); });

  it("closes a task for every linked session and keeps the folder", async () => {
    await t.run(LEAD, "PROT-123");
    t.fake.sessions.set(CHILD, { spawnedBy: LEAD, createdAt: Date.now() + 1000 });
    expect((await t.prompt(CHILD)).appendSystemContext).toContain("Task: PROT-123.");
    expect((await t.run(LEAD, "close")).text).toContain("Task PROT-123 closed");
    expect(await t.prompt(LEAD)).toBeUndefined();
    expect(await t.prompt(CHILD)).toBeUndefined();
    expect((await t.run(LEAD, "")).text).toContain("is closed");
    expect((await t.run(LEAD, "CLOSE")).text).toContain("already closed");
    expect((await t.run(OTHER, "PROT-123")).text).toContain("Reopening isn't supported");
    expect(existsSync(t.folder("PROT-123"))).toBe(true);
  });

  it("does not link a session spawned after the close", async () => {
    await t.run(LEAD, "PROT-123");
    await t.run(LEAD, "close");
    t.fake.sessions.set(CHILD, { spawnedBy: LEAD, createdAt: Date.now() + 1000 });
    expect(await t.prompt(CHILD)).toBeUndefined();
    expect(t.fake.stores.get("session-links")!.data.has(sessionKeyFor(CHILD))).toBe(false);
  });

  it("answers /tasktether close in a chat without a task", async () => {
    expect((await t.run(LEAD, "close")).text).toContain("No task in this chat");
  });

  it("keeps a task closed when a start that was paused in the folder step finishes later", async () => {
    const tasksDir = mkdtempSync(path.join(tmpdir(), "task-tether-race-"));
    let resume!: () => void;
    const paused = new Promise<void>((r) => { resume = r; });
    let entered!: () => void;
    const inFolderStep = new Promise<void>((r) => { entered = r; });
    const h = await commandHarness(async (task) => { entered(); await paused; return ensureTaskFolder(task); }, tasksDir);

    const startReply = h.run(LEAD, "PROT-15");
    await inFolderStep;                                         // the start has reserved and linked, and is now paused
    expect((await h.run(LEAD, "close")).text).toContain("Task PROT-15 closed");
    resume();
    expect((await startReply).text).toContain("was closed while it was starting");
    expect(await h.prompt(LEAD)).toBeUndefined();
    expect((await h.run(LEAD, "")).text).toContain("is closed");
  });

  it("keeps a closed task and its link when a paused start then meets a foreign folder", async () => {
    const tasksDir = mkdtempSync(path.join(tmpdir(), "task-tether-race2-"));
    let resume!: () => void;
    const paused = new Promise<void>((r) => { resume = r; });
    let entered!: () => void;
    const inFolderStep = new Promise<void>((r) => { entered = r; });
    const h = await commandHarness(async () => { entered(); await paused; return "Folder X already exists and wasn't created by /tasktether for this task."; }, tasksDir);

    const startReply = h.run(LEAD, "PROT-20");
    await inFolderStep;
    expect((await h.run(LEAD, "close")).text).toContain("Task PROT-20 closed");
    resume();
    expect((await startReply).text).toContain("was also closed meanwhile");
    expect((await h.run(LEAD, "")).text).toContain("is closed");      // the link survived
    expect((await h.run(LEAD, "PROT-21")).text).toContain("which is closed");
  });
});

describe("/tasktether purge", () => {
  const CHILD = "agent:planner:dashboard:ccc";
  let t: ReturnType<typeof setup>;
  beforeEach(() => { t = setup(); });
  const links = () => t.fake.stores.get("session-links")!.data;
  const tasks = () => t.fake.stores.get("tasks")!.data;

  it("removes a closed task's record and all its links, keeping the folder", async () => {
    await t.run(LEAD, "PROT-30");
    t.fake.sessions.set(CHILD, { spawnedBy: LEAD, createdAt: Date.now() + 1000 });
    await t.prompt(CHILD);
    await t.run(OTHER, "PROT-31");                                   // another task stays
    await t.run(LEAD, "close");
    expect((await t.run(OTHER, "purge PROT-30")).text).toContain("Task PROT-30 purged: removed its record and 2 links");
    expect(tasks().has(taskKey("PROT-30"))).toBe(false);
    expect(links().has(sessionKeyFor(LEAD))).toBe(false);
    expect(links().has(sessionKeyFor(CHILD))).toBe(false);
    expect(links().has(sessionKeyFor(OTHER))).toBe(true);
    expect(existsSync(t.folder("PROT-30"))).toBe(true);
    expect((await t.run(LEAD, "")).text).toContain("No task in this chat");
    expect(await t.prompt(CHILD)).toBeUndefined();
  });

  it("refuses open, starting and unknown tasks", async () => {
    await t.run(LEAD, "PROT-32");
    expect((await t.run(LEAD, "purge PROT-32")).text).toContain("is open. Close it first");
    expect((await t.run(LEAD, "purge PROT-99")).text).toContain("No task PROT-99");
    expect(tasks().has(taskKey("PROT-32"))).toBe(true);
  });

  it("finishes a purge that stopped after removing the links", async () => {
    await t.run(LEAD, "PROT-33");
    await t.run(LEAD, "close");
    links().delete(sessionKeyFor(LEAD));                              // as if purge stopped halfway
    expect((await t.run(OTHER, "purge PROT-33")).text).toContain("removed its record and 0 links");
    expect(tasks().has(taskKey("PROT-33"))).toBe(false);
  });

  it("frees the ID once the old folder is removed (D5)", async () => {
    await t.run(LEAD, "PROT-34");
    await t.run(LEAD, "close");
    await t.run(LEAD, "purge PROT-34");
    expect((await t.run(OTHER, "PROT-34")).text).toContain("wasn't created by /tasktether"); // old folder blocks
    rmSync(t.folder("PROT-34"), { recursive: true });
    expect((await t.run(OTHER, "PROT-34")).text).toContain("Task PROT-34 started");
  });

  it("treats purge as a reserved word, not an ID", async () => {
    expect((await t.run(LEAD, "purge")).text).toContain("isn't a valid task ID");
  });
});
