const TASK_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export function isValidTaskId(id: string): boolean {
  return TASK_ID.test(id) && id.toLowerCase() !== "close";
}
