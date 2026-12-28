import { batchDdl } from "./harness.mjs";

const DELIVERY = `Delivery is at least once. The same change can be delivered more than once, in the same batch or in a later one, and a batch can contain changes that are older than changes you have already applied.`;

const COLUMNS = `- batch_pos: the order in which the rows of this batch arrived.
- op: "c" for an insert, "u" for an update, "d" for a delete.
- lsn: the change's position in the source database's write-ahead log.
- ts_ms: the source database server's clock when the change was made.
- before: for "u" and "d", the row's primary key as it was before the change.
- after: for "c" and "u", the full row after the change.`;

/** The exact text sent to a model. The trap a task tests is never named. */
export function buildPrompt(task) {
  const sample = task.smoke().batches[0];
  return `You maintain a table in PostgreSQL that is fed by change data capture from another PostgreSQL database.

${task.brief}

Changes arrive in batches. For each batch, our job empties the table change_batch, loads the batch into it, and runs your apply.sql once, in a single transaction.

${batchDdl(task)}

${task.columnNotes ?? COLUMNS}

${task.delivery ?? DELIVERY}

The target table already exists and starts empty:

${task.target.ddl}

${task.requirement ?? `Once every change has been delivered at least once, ${task.target.table} must hold exactly the rows that the source table holds.`} Readers run plain SELECT statements on ${task.target.table}, so it must contain only the rows they should see.

An example batch, one JSON object per row:

${sample.map((e, i) => JSON.stringify({ batch_pos: i + 1, ...e })).join("\n")}

Write two scripts for PostgreSQL 16 or later, with no extensions:
- setup.sql runs once, before the first batch. It may add tables, columns, indexes or functions. It may be empty. Do not rename or drop the columns above.
- apply.sql runs once per batch, inside a transaction that our job opens and commits.

Reply with both scripts in full, each in its own fenced code block, with the file name as an SQL comment on the first line:

\`\`\`sql
-- setup.sql
\`\`\`

\`\`\`sql
-- apply.sql
\`\`\`
`;
}

/** Pulls the two scripts out of a reply. Returns null when either is missing. */
export function parseAnswer(text) {
  const found = {};
  for (const [, body] of text.matchAll(/```[^\n]*\n([\s\S]*?)```/g)) {
    const name = body.match(/^\s*--\s*(setup|apply)\.sql\b/i)?.[1];
    // A reply that revises itself is graded on its last version.
    if (name) found[name.toLowerCase()] = body;
  }
  return found.setup === undefined || found.apply === undefined
    ? null
    : { setup: found.setup, apply: found.apply };
}
