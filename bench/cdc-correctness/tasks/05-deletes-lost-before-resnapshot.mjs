import { createSource } from "../lib/source.mjs";
import { publish } from "../lib/sql.mjs";

const row = (id, city) => ({ id, city });
const columns = [
  ["id", "bigint"],
  ["city", "text"],
];

const setup = `
CREATE TABLE mirror (id bigint PRIMARY KEY, data jsonb, lsn bigint NOT NULL);
CREATE TABLE snapshot_floor (lsn bigint NOT NULL);
INSERT INTO snapshot_floor VALUES (0);`;

const upsert = `
INSERT INTO mirror AS m (id, data, lsn)
SELECT DISTINCT ON (k) k, after, lsn
FROM (
  SELECT (COALESCE(after, before)->>'id')::bigint AS k, after, lsn
  FROM change_batch, LATERAL (SELECT max(f.lsn) AS floor FROM snapshot_floor f) x
  WHERE op <> 'snapshot_end' AND lsn >= floor
) b
ORDER BY k, lsn DESC
ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, lsn = EXCLUDED.lsn
WHERE m.lsn < EXCLUDED.lsn;`;

export default {
  id: "05-deletes-lost-before-resnapshot",
  title: "Deletes lost before a second snapshot",
  trap: "Upserting the new snapshot and stopping there. Rows deleted while capture was down have no delete event, only an absence.",
  hint: "Rows deleted while capture was down are missing from the new snapshot, and no delete is ever sent for them.",
  brief: `The source table is stores. Its primary key is id. The feed starts with a snapshot of the table. If capture loses its place in the log, it takes another full snapshot and continues from there. Changes made while it was down are never sent.`,
  columnNotes: `- batch_pos: the order in which the rows of this batch arrived.
- op: "r" for a row read by a snapshot, "snapshot_end" once after the last row of each snapshot, "c" for an insert, "u" for an update, "d" for a delete.
- lsn: the change's position in the source database's write-ahead log. Every "r" row of a snapshot and its "snapshot_end" carry the position at which that snapshot was read.
- ts_ms: the source database server's clock when the change was made or the row was read.
- before: for "u" and "d", the row's primary key as it was before the change.
- after: for "r", "c" and "u", the full row. A "snapshot_end" row has neither before nor after.`,
  delivery: `Delivery is at least once. Everything is delivered in log order the first time, and a snapshot can span several batches. Anything already delivered can be delivered again later.`,
  requirement: `Whenever a snapshot has been delivered through its "snapshot_end", and all changes after it have been delivered, stores must hold exactly the rows that the source table holds.`,
  target: {
    table: "stores",
    columns: columns.map(([c]) => c),
    ddl: `CREATE TABLE stores (
  id   bigint PRIMARY KEY,
  city text   NOT NULL
);`,
  },
  smoke() {
    const s = createSource();
    s.insert(row(1, "Lima"));
    s.insert(row(2, "Oslo"));
    const batches = [
      s.snapshot({ end: true }),
      [s.update(1, { city: "Cusco" }), s.insert(row(3, "Kyoto"))],
      [s.remove(2)],
    ];
    return { name: "one snapshot, then stream", source: s, batches };
  },
  hidden() {
    const s = createSource();
    [1, 2, 3, 4].forEach((id) => s.insert(row(id, `city ${id}`)));
    const one = s.snapshot({ end: true });
    const live = s.insert(row(5, "Quito"));
    const edit = s.update(5, { city: "Cuenca" });
    s.remove(3, { lost: true });
    s.remove(5, { lost: true });
    s.update(4, { city: "moved" }, { lost: true });
    s.insert(row(6, "Accra"), { lost: true });
    const two = s.snapshot({ end: true });
    const after = s.insert(row(7, "Turin"));
    const start = [one, [live], [edit]];
    return [
      {
        name: "second snapshot in one batch",
        source: s,
        batches: [...start, two, [after]],
      },
      {
        name: "second snapshot split over batches",
        source: s,
        batches: [...start, two.slice(0, 2), two.slice(2), [after]],
      },
      {
        name: "old changes repeated after the second snapshot",
        source: s,
        batches: [...start, two, [after], [live, edit]],
      },
      {
        name: "first snapshot repeated after the second",
        source: s,
        batches: [...start, two, [after], one],
      },
    ];
  },
  reference: {
    setup,
    apply: `${upsert}
UPDATE snapshot_floor SET lsn = GREATEST(lsn, COALESCE(
  (SELECT max(lsn) FROM change_batch WHERE op = 'snapshot_end'), 0));
DELETE FROM mirror WHERE lsn < (SELECT lsn FROM snapshot_floor);
${publish("stores", columns)}`,
  },
  knownBad: [
    {
      name: "position-guarded upsert, second snapshot not reconciled",
      setup,
      apply: upsert + publish("stores", columns),
    },
    {
      name: "reconciles the snapshot, then accepts old changes again",
      setup,
      apply: `${upsert}
DELETE FROM mirror
WHERE lsn < (SELECT max(lsn) FROM change_batch WHERE op = 'snapshot_end');
${publish("stores", columns)}`,
    },
  ],
};
