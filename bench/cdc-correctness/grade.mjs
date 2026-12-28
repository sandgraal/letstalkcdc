#!/usr/bin/env node
/**
 * Grades saved model replies. Calls no model and costs nothing.
 *
 *   node bench/cdc-correctness/grade.mjs <answers-directory> [results.json]
 *
 * Replies are stored as <answers>/<model>/<task-id>/<run>.md. Each one is
 * graded in its own process with a time limit, so a script that never ends
 * cannot stop the rest.
 */
import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createDb, grade } from "./lib/harness.mjs";
import { parseAnswer } from "./lib/prompt.mjs";
import { summarize } from "./lib/summary.mjs";
import { tasks } from "./tasks/index.mjs";

const TIMEOUT_MS = 60_000;
const PARALLEL = 3;
const self = fileURLToPath(import.meta.url);

async function gradeOne(taskId, file) {
  const task = tasks.find((t) => t.id === taskId);
  const answer = parseAnswer(readFileSync(file, "utf8"));
  if (!answer) return { task: taskId, verdict: "no-answer", results: [] };
  return grade(await createDb(), task, answer);
}

const inChild = (taskId, file) =>
  new Promise((resolve) => {
    execFile(
      process.execPath,
      [self, "--one", taskId, file],
      { timeout: TIMEOUT_MS, killSignal: "SIGKILL", maxBuffer: 2 ** 26 },
      (error, stdout) => {
        if (!error) return resolve(JSON.parse(stdout));
        const verdict = error.killed ? "timeout" : "grader-error";
        resolve({ task: taskId, verdict, results: [], error: error.message });
      },
    );
  });

const visible = (dir) =>
  readdirSync(dir)
    .filter((n) => !n.startsWith("."))
    .sort();

async function main(root, out) {
  const jobs = [];
  for (const model of visible(root)) {
    for (const task of tasks) {
      const dir = path.join(root, model, task.id);
      if (!existsSync(dir)) continue;
      for (const run of visible(dir)) {
        jobs.push({ model, task: task.id, run, file: path.join(dir, run) });
      }
    }
  }
  const graded = [];
  const worker = async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) {
      const { model, run, task, file } = job;
      graded.push({ model, run, ...(await inChild(task, file)) });
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  graded.sort((a, b) =>
    `${a.model}/${a.task}/${a.run}`.localeCompare(
      `${b.model}/${b.task}/${b.run}`,
    ),
  );
  if (out) writeFileSync(out, `${JSON.stringify(graded, null, 2)}\n`);
  console.log(summarize(graded));
}

const args = process.argv.slice(2);
if (args[0] === "--one") {
  const result = await gradeOne(args[1], args[2]);
  process.stdout.write(JSON.stringify(result), () => process.exit(0));
} else if (args.length >= 1 && existsSync(args[0])) {
  await main(args[0], args[1]);
} else {
  console.error("usage: grade.mjs <answers-directory> [results.json]");
  process.exit(2);
}
