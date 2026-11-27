const TASK_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

const RESERVED = new Set(["close", "purge"]);

export function isValidTaskId(id: string): boolean {
  return TASK_ID.test(id) && !RESERVED.has(id.toLowerCase());
}
