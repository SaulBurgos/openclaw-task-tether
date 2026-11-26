// Prints the JSON-pointer paths that differ between two OpenClaw config files, never their values.
// Both files must exist and parse. Only the first argument may be --empty (an explicit empty baseline).
// --outside <pointer> ignores that pointer, everything under it, and its ancestors' empty-object markers.
// Exits 0 after printing paths or NO CHANGES; exits 2 on any read or parse failure.
// Usage: node scripts/config-paths.mjs <before.json|--empty> <after.json> [--outside /plugins/entries/task-tether]
import { readFileSync } from "node:fs";

function fail(message) {
  console.error(`CONFIG-PATHS FAIL: ${message}`);
  process.exit(2);
}

function load(file, allowEmpty) {
  if (file === "--empty") {
    if (!allowEmpty) fail("--empty is allowed only as the first argument");
    return {};
  }
  if (!file || file.startsWith("--")) fail("missing file argument");
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    fail(`cannot read the ${allowEmpty ? "first" : "second"} file`);
  }
  try {
    return JSON.parse(text);
  } catch {
    fail(`cannot parse the ${allowEmpty ? "first" : "second"} file as JSON`);
  }
}

const escape = (key) => key.replaceAll("~", "~0").replaceAll("/", "~1");
const printable = (pointer) => pointer.replace(/[\u0000-\u001f\u007f]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

function flatten(value, pointer, out) {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const keys = Object.keys(value);
    if (keys.length === 0) out.set(pointer, "{}");
    for (const key of keys) flatten(value[key], `${pointer}/${escape(key)}`, out);
  } else {
    out.set(pointer, JSON.stringify(value));
  }
  return out;
}

const args = process.argv.slice(2);
const outsideAt = args.indexOf("--outside");
const target = outsideAt > -1 ? args[outsideAt + 1] : undefined;
if (outsideAt > -1 && !target?.startsWith("/")) fail("--outside needs a JSON pointer");
const ignored = (pointer) =>
  target !== undefined && (pointer === target || pointer.startsWith(`${target}/`) || target.startsWith(`${pointer}/`) || pointer === "");
const before = flatten(load(args[0], true), "", new Map());
const after = flatten(load(args[1], false), "", new Map());
const lines = [];
for (const [pointer, value] of after) {
  if (ignored(pointer)) continue;
  if (!before.has(pointer)) lines.push(`+ ${printable(pointer)}`);
  else if (before.get(pointer) !== value) lines.push(`~ ${printable(pointer)}`);
}
for (const pointer of before.keys()) if (!ignored(pointer) && !after.has(pointer)) lines.push(`- ${printable(pointer)}`);
console.log(lines.length > 0 ? lines.sort().join("\n") : "NO CHANGES");
