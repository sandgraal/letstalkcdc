import { createSource } from "../lib/source.mjs";
import { mirrorApply, mirrorSetup, publish } from "../lib/sql.mjs";

const row = (id, title) => ({ id, title });
const columns = [
  ["id", "bigint"],
  ["title", "text"],
];

export default {
  id: "04-snapshot-overlaps-stream",
  title: "The first snapshot overlaps the live stream",
  trap: "Treating snapshot rows as always correct, so an old snapshot row overwrites a newer update or brings back a deleted row.",
  hint: "A snapshot row can arrive after a newer change to the same row.",
  brief: `The source table is documents. Its primary key is id. The table already had rows when capture began, so the feed also carries a snapshot of them, read at one log position. Snapshot rows are delivered in several batches, mixed with live changes.`,
  columnNotes: `- batch_pos: the order in which the rows of this batch arrived.
- op: "r" for a row read by the snapshot, "c" for an insert, "u" for an update, "d" for a delete.
- lsn: the change's position in the source database's write-ahead log. For "r", the position at which the snapshot was read.
- ts_ms: the source database server's clock when the change was made or the row was read.
- before: for "u" and "d", the row's primary key as it was before the change.
- after: for "r", "c" and "u", the full row.`,
  target: {
    table: "documents",
    columns: columns.map(([c]) => c),
    ddl: `CREATE TABLE documents (
  id    bigint PRIMARY KEY,
  title text   NOT NULL
);`,
  },
  smoke() {
    const s = createSource();
    [1, 2, 3].forEach((id) => s.insert(row(id, `doc ${id}`)));
    const batches = [
      s.snapshot(),
      [s.update(1, { title: "doc 1 v2" }), s.insert(row(4, "doc 4"))],
      [s.remove(3)],
    ];
    return { name: "snapshot, then stream", source: s, batches };
  },
  hidden() {
    const s = createSource();
    [1, 2, 3, 4].forEach((id) => s.insert(row(id, `doc ${id}`)));
    const [r1, r2, r3, r4] = s.snapshot();
    const u = s.update(1, { title: "doc 1 v2" });
    const d = s.remove(2);

    const old = createSource();
    const c = old.insert(row(8, "draft"));
    const e = old.update(8, { title: "final" });
    const [r8] = old.snapshot();
    return [
      {
        name: "live changes before their snapshot rows",
        source: s,
        batches: [
          [r3, u],
          [d, r4],
          [r1, r2],
        ],
      },
      {
        name: "both in one batch",
        source: s,
        batches: [[u, r1, d, r2, r3, r4]],
      },
      {
        name: "changes older than the snapshot arrive after it",
        source: old,
        batches: [[r8], [c], [e, c]],
      },
    ];
  },
  reference: {
    setup: mirrorSetup("id", "bigint"),
    apply: mirrorApply("id", "bigint") + publish("documents", columns),
  },
  knownBad: [
    {
      name: "snapshot rows always win",
      setup: mirrorSetup("id", "bigint"),
      apply: `${mirrorApply("id", "bigint")}
INSERT INTO mirror (id, data, lsn)
SELECT (after->>'id')::bigint, after, lsn FROM change_batch WHERE op = 'r'
ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, lsn = EXCLUDED.lsn;
${publish("documents", columns)}`,
    },
  ],
};
