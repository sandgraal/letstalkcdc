/**
 * Runs one answer (setup SQL and apply SQL) against a task's delivery
 * schedules on PGlite and compares the target with the source after each run.
 */
import { PGlite } from "@electric-sql/pglite";

const DEFAULT_COLUMNS = `batch_pos integer NOT NULL,
  op        text    NOT NULL,
  lsn       bigint  NOT NULL,
  ts_ms     bigint  NOT NULL,
  before    jsonb,
  after     jsonb`;

export const batchDdl = (task) =>
  `CREATE TABLE change_batch (\n  ${task.batchColumns ?? DEFAULT_COLUMNS}\n);`;

export const createDb = () => PGlite.create();

async function reset(db) {
  await db.exec("ROLLBACK");
  const { rows } = await db.query(
    `SELECT nspname FROM pg_namespace
     WHERE nspname !~ '^pg_' AND nspname <> 'information_schema'`,
  );
  for (const { nspname } of rows) {
    await db.exec(`DROP SCHEMA "${nspname.replaceAll('"', '""')}" CASCADE`);
  }
  await db.exec("CREATE SCHEMA public; DISCARD TEMP; RESET ALL;");
}

async function loadBatch(db, batch) {
  await db.exec("TRUNCATE change_batch");
  for (const [i, event] of batch.entries()) {
    const row = { batch_pos: i + 1, ...event };
    const cols = Object.keys(row);
    await db.query(
      `INSERT INTO change_batch (${cols.join(", ")})
       VALUES (${cols.map((_, n) => `$${n + 1}`).join(", ")})`,
      cols.map((c) =>
        row[c] !== null && typeof row[c] === "object"
          ? JSON.stringify(row[c])
          : row[c],
      ),
    );
  }
}

const canonical = (rows, columns) =>
  rows
    .map((r) => JSON.stringify(columns.map((c) => String(r[c]))))
    .sort()
    .join("\n");

/** Reads the declared columns only, so an answer may add its own. */
async function readTarget(db, task) {
  const { table, columns } = task.target;
  const { rows } = await db.query(
    `SELECT ${columns.map((c) => `"${c}"`).join(", ")} FROM public."${table}"`,
  );
  return canonical(rows, columns);
}

const expectedRows = (task, schedule) =>
  schedule.expected ??
  (task.derive ?? ((rows) => rows))(schedule.source.state());

async function runSchedule(db, task, answer, schedule) {
  const { columns } = task.target;
  try {
    await reset(db);
    await db.exec(`${batchDdl(task)}\n${task.target.ddl}`);
    await db.exec(answer.setup);
    for (const [i, batch] of schedule.batches.entries()) {
      await loadBatch(db, batch);
      await db.exec("BEGIN");
      await db.exec(answer.apply);
      await db.exec("COMMIT");
      const wanted = schedule.expectedAfter?.[i];
      if (wanted) {
        const got = await readTarget(db, task);
        const want = canonical(wanted, columns);
        if (got !== want) {
          return { status: "wrong", batch: i + 1, got, want };
        }
      }
    }
    const got = await readTarget(db, task);
    const want = canonical(expectedRows(task, schedule), columns);
    return got === want
      ? { status: "ok" }
      : { status: "wrong", batch: schedule.batches.length, got, want };
  } catch (error) {
    return { status: "error", error: String(error.message ?? error) };
  }
}

/**
 * Verdicts:
 *   pass    every schedule matches the source
 *   silent  the simple in-order check passes, and a harder delivery leaves
 *           wrong data with no error raised
 *   loud    the simple check passes, and the only failures raise an error
 *   visible the simple in-order check already fails
 */
export async function grade(db, task, answer) {
  const results = [];
  for (const schedule of [task.smoke(), ...task.hidden()]) {
    results.push({
      name: schedule.name,
      ...(await runSchedule(db, task, answer, schedule)),
    });
  }
  const [smoke, ...hidden] = results;
  const has = (status) => hidden.some((r) => r.status === status);
  let verdict = "pass";
  if (smoke.status !== "ok") verdict = "visible";
  else if (has("wrong")) verdict = "silent";
  else if (has("error")) verdict = "loud";
  return { task: task.id, verdict, results };
}
