import type { TaskRecord } from "./store.js";

export function pointerText(task: TaskRecord): string {
  return [
    `Task: ${task.taskId}.`,
    `Task folder: ${task.folder}`,
    "Before acting on this task, read the files in the task folder; they record its current state and next step.",
  ].join("\n");
}
