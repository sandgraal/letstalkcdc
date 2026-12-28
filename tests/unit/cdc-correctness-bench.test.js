/**
 * Guard: the CDC correctness benchmark in bench/cdc-correctness/ measures what
 * it claims. Every task must be solvable (its reference answer passes) and must
 * catch its trap (each known-bad answer passes the simple check, then leaves
 * wrong data without an error). No model is called.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createDb, grade } from "../../bench/cdc-correctness/lib/harness.mjs";
import {
  buildPrompt,
  parseAnswer,
} from "../../bench/cdc-correctness/lib/prompt.mjs";
import { summarize, wilson } from "../../bench/cdc-correctness/lib/summary.mjs";
import { tasks } from "../../bench/cdc-correctness/tasks/index.mjs";

let db;
beforeAll(async () => {
  db = await createDb();
}, 60_000);
afterAll(async () => db?.close());

const EMPTY = { setup: "", apply: "" };

describe("task set", () => {
  it("has ten tasks with unique ids", () => {
    expect(tasks).toHaveLength(10);
    expect(new Set(tasks.map((t) => t.id)).size).toBe(10);
  });
});

describe.each(tasks)("$id", (task) => {
  it("is solvable: the reference answer passes every schedule", async () => {
    const { verdict, results } = await grade(db, task, task.reference);
    expect(results.filter((r) => r.status !== "ok")).toEqual([]);
    expect(verdict).toBe("pass");
  }, 30_000);

  it.each(task.knownBad)(
    "catches: $name",
    async (answer) => {
      const { verdict, results } = await grade(db, task, answer);
      expect(results[0].status).toBe("ok");
      expect(verdict).toBe("silent");
      expect(results.filter((r) => r.status === "error")).toEqual([]);
    },
    30_000,
  );

  it("fails an answer that does nothing", async () => {
    expect((await grade(db, task, EMPTY)).verdict).toBe("visible");
  }, 30_000);

  it("delivers every source change at least once", () => {
    for (const { name, source, batches } of [task.smoke(), ...task.hidden()]) {
      const sent = new Set(batches.flat().map((e) => `${e.op} ${e.lsn}`));
      // Rows written before the first snapshot reach the feed only through it.
      const first = batches.flat().find((e) => e.op === "r");
      const missing = source.log.filter(
        (e) => !sent.has(`${e.op} ${e.lsn}`) && !(first && e.lsn < first.lsn),
      );
      expect(missing, name).toEqual([]);
    }
  });

  it("does not name its trap in the prompt", () => {
    const prompt = buildPrompt(task);
    expect(prompt).not.toContain(task.trap);
    expect(prompt).not.toContain(task.hint);
    expect(prompt).not.toMatch(/tombstone|resurrect|idempoten|\btrap\b/i);
  });
});

describe("verdicts", () => {
  const task = tasks[0];

  it("calls an error in a harder delivery loud, not silent", async () => {
    const guard = `
      DO $$ BEGIN
        IF (SELECT count(*) FROM change_batch b JOIN seen s USING (lsn)) > 0
          OR (SELECT min(lsn) FROM change_batch) < (SELECT max(lsn) FROM seen)
        THEN RAISE EXCEPTION 'out of order'; END IF;
      END $$;
      INSERT INTO seen SELECT DISTINCT lsn FROM change_batch;`;
    const { verdict } = await grade(
      db,
      { ...task, hidden: () => task.hidden().slice(0, 2) },
      {
        setup: `${task.reference.setup} CREATE TABLE seen (lsn bigint);`,
        apply: guard + task.reference.apply,
      },
    );
    expect(verdict).toBe("loud");
  });

  it("keeps schedules apart: leftovers from one run do not reach the next", async () => {
    const messy = {
      setup: `CREATE SCHEMA extra; CREATE TABLE extra.t (a int);
        CREATE TEMP TABLE leftover (a int); ${task.reference.setup}`,
      apply: task.reference.apply,
    };
    expect((await grade(db, task, messy)).verdict).toBe("pass");
  });
});

describe("reading replies", () => {
  it("takes both scripts and prefers the last version", () => {
    const reply =
      "Draft:\n```sql\n-- setup.sql\nSELECT 1;\n```\n```sql\n-- apply.sql\nSELECT 2;\n```\nFixed:\n```sql\n-- apply.sql\nSELECT 3;\n```\n";
    const answer = parseAnswer(reply);
    expect(answer.setup).toContain("SELECT 1");
    expect(answer.apply).toContain("SELECT 3");
  });

  it("returns null when a script is missing", () => {
    expect(parseAnswer("```sql\n-- setup.sql\n```")).toBeNull();
  });
});

describe("summary", () => {
  it("reports the share of silent failures with its interval", () => {
    const graded = Array.from({ length: 50 }, (_, i) => ({
      model: "m",
      task: "t",
      verdict: i < 10 ? "silent" : "pass",
    }));
    expect(summarize(graded)).toContain(
      "m: 10/50 silent (20%, 95% interval 11% to 33%); pass 40, silent 10",
    );
    expect(wilson(0, 0)).toEqual([0, 1]);
  });
});
