#!/usr/bin/env node
/**
 * Writes one prompt file per task. Calls no model and costs nothing.
 *
 *   node bench/cdc-correctness/prompts.mjs <output-directory>
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { buildPrompt } from "./lib/prompt.mjs";
import { tasks } from "./tasks/index.mjs";

const dir = process.argv[2];
if (!dir) {
  console.error("usage: prompts.mjs <output-directory>");
  process.exit(2);
}
mkdirSync(dir, { recursive: true });
for (const task of tasks) {
  writeFileSync(path.join(dir, `${task.id}.md`), buildPrompt(task));
}
console.log(`${tasks.length} prompts written to ${dir}`);
