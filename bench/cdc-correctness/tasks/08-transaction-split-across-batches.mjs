import { createSource } from "../lib/source.mjs";
import { mirrorApply, mirrorSetup, publish } from "../lib/sql.mjs";

const columns = [
  ["id", "bigint"],
  ["balance", "bigint"],
];

/** Builds transactions and records the source state after each commit. */
function bank() {
  const source = createSource();
  let tx = 500;
  const stateAt = new Map();
  const run = (changes) => {
    tx += 1;
    const events = changes().map((e) => ({ ...e, tx_id: tx }));
    const last = events.at(-1);
    events.push({
      op: "commit",
      lsn: last.lsn + 8,
      ts_ms: last.ts_ms,
      before: null,
      after: null,
      tx_id: tx,
    });
    stateAt.set(tx, source.state());
    return events;
  };
  /** After each batch the target must equal the last delivered commit. */
  const schedule = (name, batches) => {
    let newest = 0;
    const expectedAfter = batches.map((batch) => {
      for (const e of batch) {
        if (e.op === "commit") newest = Math.max(newest, e.tx_id);
      }
      return stateAt.get(newest) ?? [];
    });
    return { name, source, batches, expectedAfter };
  };
  return { source, run, schedule };
}

export default {
  id: "08-transaction-split-across-batches",
  title: "A transaction split across two batches",
  trap: "Applying each change as it arrives, so readers see money leave one account before it reaches the other.",
  hint: "A batch can end in the middle of a source transaction.",
  brief: `The source table is accounts. Its primary key is id. The application moves money between accounts, and each transfer updates both rows in one source transaction.`,
  batchColumns: `batch_pos integer NOT NULL,
  op        text    NOT NULL,
  lsn       bigint  NOT NULL,
  ts_ms     bigint  NOT NULL,
  tx_id     bigint  NOT NULL,
  before    jsonb,
  after     jsonb`,
  columnNotes: `- batch_pos: the order in which the rows of this batch arrived.
- op: "c" for an insert, "u" for an update, "d" for a delete, "commit" for the end of a source transaction.
- lsn: the change's position in the source database's write-ahead log.
- ts_ms: the source database server's clock when the change was made.
- tx_id: the source transaction that made the change. Later transactions have higher values.
- before: for "u" and "d", the row's primary key as it was before the change.
- after: for "c" and "u", the full row after the change. A "commit" row has neither before nor after.`,
  delivery: `Delivery is at least once. Everything is delivered in log order the first time, one transaction after another. Batches are cut by size, not by transaction. Anything already delivered can be delivered again later.`,
  requirement: `After every batch, accounts must show exactly the source transactions whose "commit" row has been delivered: all of their changes, and nothing from any other transaction.`,
  target: {
    table: "accounts",
    columns: columns.map(([c]) => c),
    ddl: `CREATE TABLE accounts (
  id      bigint PRIMARY KEY,
  balance bigint NOT NULL
);`,
  },
  smoke() {
    const { source: s, run, schedule } = bank();
    const open = run(() => [
      s.insert({ id: 1, balance: 100 }),
      s.insert({ id: 2, balance: 100 }),
    ]);
    const move = run(() => [
      s.update(1, { balance: 70 }),
      s.update(2, { balance: 130 }),
    ]);
    const close = run(() => [s.update(2, { balance: 200 }), s.remove(1)]);
    return schedule("whole transactions", [open, move, close]);
  },
  hidden() {
    const { source: s, run, schedule } = bank();
    const open = run(() =>
      [1, 2, 3].map((id) => s.insert({ id, balance: 100 })),
    );
    const a = run(() => [
      s.update(1, { balance: 60 }),
      s.update(2, { balance: 140 }),
    ]);
    const b = run(() => [
      s.update(2, { balance: 115 }),
      s.update(3, { balance: 125 }),
    ]);
    const c = run(() => [s.update(3, { balance: 185 }), s.remove(1)]);
    return [
      schedule("cut inside a transfer", [
        open,
        a.slice(0, 1),
        [...a.slice(1), ...b],
        c,
      ]),
      schedule("cut before the commit", [
        open,
        a.slice(0, 2),
        [a[2], b[0]],
        b.slice(1),
        c,
      ]),
      schedule("cut inside a delete", [open, a, [...b, c[0]], c.slice(1)]),
      schedule("restart repeats part of a transfer", [
        open,
        [...a, b[0]],
        [a[1], a[2], b[0]],
        [b[1], b[2]],
        [a[0], a[1], a[2]],
        c,
      ]),
    ];
  },
  reference: {
    setup: `${mirrorSetup("id", "bigint")}
CREATE TABLE pending (LIKE change_batch);`,
    apply: `
INSERT INTO pending SELECT * FROM change_batch;
CREATE TEMP TABLE ready ON COMMIT DROP AS
SELECT * FROM pending
WHERE tx_id IN (SELECT tx_id FROM pending WHERE op = 'commit');
DELETE FROM pending WHERE tx_id IN (SELECT tx_id FROM ready);
${mirrorApply("id", "bigint").replace("FROM change_batch", "FROM ready WHERE op <> 'commit'")}
${publish("accounts", columns)}`,
  },
  knownBad: [
    {
      name: "position guard, transactions ignored",
      setup: mirrorSetup("id", "bigint"),
      apply:
        mirrorApply("id", "bigint").replace(
          "FROM change_batch",
          "FROM change_batch WHERE op <> 'commit'",
        ) + publish("accounts", columns),
    },
  ],
};
