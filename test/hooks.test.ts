import path from "node:path";
import { describe, expect, it } from "vitest";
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
