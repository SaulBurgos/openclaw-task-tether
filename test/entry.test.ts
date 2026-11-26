import { describe, expect, it } from "vitest";
import entry from "../src/index.js";
import { createFakeApi } from "./fake-api.js";

describe("plugin entry", () => {
  it("registers the tasktether command and only the prompt hook", () => {
    const fake = createFakeApi({ workspaceRoot: "/tmp/unused" });
    entry.register(fake.api);
    expect(entry.id).toBe("task-tether");
    expect(fake.command().name).toBe("tasktether");
    expect([...fake.hooks.keys()]).toEqual(["before_prompt_build"]);
  });
});
