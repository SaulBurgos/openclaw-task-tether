import path from "node:path";
import { describe, expect, it } from "vitest";
import { sessionKeyFor } from "../src/store.js";
import { setup } from "./fake-api.js";

const LEAD = "agent:lead:dashboard:aaa";

describe("before_prompt_build pointer", () => {
  it("adds and logs nothing for unlinked or keyless sessions", async () => {
    const t = setup();
    expect(await t.prompt("agent:lead:dashboard:zzz")).toBeUndefined();
    expect(await t.prompt(undefined)).toBeUndefined();
    expect(t.fake.logs).toEqual([]);
  });

  it("adds the task and absolute folder for a linked session and logs only metadata", async () => {
    const t = setup();
    await t.run(LEAD, "PROT-123");
    const result = await t.prompt(LEAD, "run-42", { kind: "inter_session", sourceTool: "subagent_announce" });
    expect(result.appendSystemContext).toContain("Task: PROT-123.");
    expect(result.appendSystemContext).toContain(path.join(t.root, "lead", "work", "tasks", "PROT-123"));
    expect(result.prependContext).toBeUndefined();
    expect(t.fake.logs).toEqual([
      `task-tether: pointer task=PROT-123 session=${LEAD} run=run-42 origin=inter_session/subagent_announce`,
    ]);
  });
});

const CHILD = "agent:planner:dashboard:ccc";
const GRANDCHILD = "agent:coder:subagent:ddd";
const later = () => Date.now() + 1000;

describe("first-prompt linking from spawnedBy", () => {
  it("links a child on its first prompt when its linked parent spawned it after /tasktether", async () => {
    const t = setup();
    await t.run(LEAD, "PROT-123");
    t.fake.sessions.set(CHILD, { spawnedBy: LEAD, createdAt: later() });
    expect((await t.prompt(CHILD, "child-run-1")).appendSystemContext).toContain("Task: PROT-123.");
    expect(t.fake.logs).toEqual([
      `task-tether: linked session=${CHILD} task=PROT-123 parent=${LEAD} run=child-run-1 age=createdAt`,
      `task-tether: pointer task=PROT-123 session=${CHILD} run=child-run-1 origin=-/-`,
    ]);
    expect(t.fake.stores.get("session-links")!.data.get(sessionKeyFor(CHILD))).toMatchObject({ sessionKey: CHILD, via: "spawnedBy", parentSessionKey: LEAD });
  });

  it("links a grandchild through its linked parent", async () => {
    const t = setup();
    await t.run(LEAD, "PROT-123");
    t.fake.sessions.set(CHILD, { spawnedBy: LEAD, createdAt: later() });
    t.fake.sessions.set(GRANDCHILD, { spawnedBy: CHILD, createdAt: later() });
    await t.prompt(CHILD);
    expect((await t.prompt(GRANDCHILD)).appendSystemContext).toContain("Task: PROT-123.");
  });

  it("refuses /tasktether in a session that inherited a task", async () => {
    const t = setup();
    await t.run(LEAD, "PROT-123");
    t.fake.sessions.set(CHILD, { spawnedBy: LEAD, createdAt: later() });
    await t.prompt(CHILD);
    expect((await t.run(CHILD, "PROT-2")).text).toContain("already on task PROT-123");
  });

  it("does not link a child created before /tasktether, or one without createdAt", async () => {
    const t = setup();
    await t.run(LEAD, "PROT-123");
    t.fake.sessions.set(CHILD, { spawnedBy: LEAD, createdAt: 0 });
    t.fake.sessions.set(GRANDCHILD, { spawnedBy: LEAD, sessionStartedAt: later() });
    expect(await t.prompt(CHILD)).toBeUndefined();
    expect(await t.prompt(GRANDCHILD)).toBeUndefined();
  });

  it("does nothing when the parent is unlinked or the entry has no parent", async () => {
    const t = setup();
    t.fake.sessions.set(CHILD, { spawnedBy: LEAD, createdAt: later() });
    t.fake.sessions.set(LEAD, {});
    expect(await t.prompt(CHILD)).toBeUndefined();
    expect(await t.prompt(LEAD)).toBeUndefined();
    expect(t.fake.stores.get("session-links")?.data.size ?? 0).toBe(0);
    expect(t.fake.logs).toEqual([]);
  });

  it("never moves a session that is already linked", async () => {
    const t = setup();
    await t.run(LEAD, "PROT-1");
    await t.run(CHILD, "PROT-2");
    t.fake.sessions.set(CHILD, { spawnedBy: LEAD, createdAt: later() });
    expect((await t.prompt(CHILD)).appendSystemContext).toContain("Task: PROT-2.");
  });
});
