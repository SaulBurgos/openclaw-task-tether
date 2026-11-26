// Reads `openclaw plugins inspect task-tether --runtime --json` on stdin.
// Passes only with the observed schema, exactly the `tasktether` command, exactly the
// before_prompt_build typed hook, and an empty diagnostics list.
import { readFileSync } from "node:fs";

function fail(reason) {
  console.error(`INSPECT FAIL: ${reason}`);
  process.exit(1);
}

let data;
try {
  data = JSON.parse(readFileSync(0, "utf8"));
} catch {
  fail("input is not JSON");
}
if (!Array.isArray(data?.typedHooks) || !Array.isArray(data?.commands) || !Array.isArray(data?.diagnostics)) {
  fail("typedHooks, commands or diagnostics is missing or not a list");
}
const hooks = data.typedHooks.map((h) => (typeof h?.name === "string" ? h.name : "?")).sort();
const commands = data.commands.map((c) => (typeof c === "string" ? c : "?")).sort();
if (JSON.stringify(hooks) !== JSON.stringify(["before_prompt_build"])) fail(`hooks are ${hooks.length}, expected exactly before_prompt_build`);
if (JSON.stringify(commands) !== JSON.stringify(["tasktether"])) fail(`commands are ${commands.length}, expected exactly tasktether`);
if (data.diagnostics.length > 0) fail(`diagnostics=${data.diagnostics.length}`);
console.log("INSPECT OK hooks=before_prompt_build commands=tasktether");
