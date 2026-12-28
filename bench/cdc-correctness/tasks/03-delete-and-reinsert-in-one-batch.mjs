import { createSource } from "../lib/source.mjs";
import { mirrorApply, mirrorSetup, publish } from "../lib/sql.mjs";

const row = (id, name, seats) => ({ id, name, seats });
const columns = [
  ["id", "bigint"],
  ["name", "text"],
  ["seats", "integer"],
];

export default {
  id: "03-delete-and-reinsert-in-one-batch",
  title: "Delete and re-insert inside one batch",
  trap: "Running all upserts and then all deletes, or the reverse, so the result depends on the statement order instead of the log order.",
  hint: "One batch can hold several changes to the same row, including a delete followed by a new insert.",
  brief:
    "The source table is teams. Its primary key is id, and the application reuses ids.",
  target: {
    table: "teams",
    columns: columns.map(([c]) => c),
    ddl: `CREATE TABLE teams (
  id    bigint  PRIMARY KEY,
  name  text    NOT NULL,
  seats integer NOT NULL
);`,
  },
  smoke() {
    const s = createSource();
    const batches = [
      [s.insert(row(1, "red", 5)), s.insert(row(2, "blue", 3))],
      [s.update(1, { seats: 6 }), s.remove(2)],
      [s.insert(row(3, "green", 9))],
    ];
    return { name: "in order", source: s, batches };
  },
  hidden() {
    const s = createSource();
    const seed = s.insert(row(1, "red", 5));
    const gone = s.remove(1);
    const again = s.insert(row(1, "crimson", 8));
    const up = s.update(1, { seats: 9 });

    const t = createSource();
    const a = t.insert(row(2, "blue", 3));
    const b = t.update(2, { seats: 4 });
    const c = t.remove(2);
    return [
      {
        name: "delete, insert, update in one batch",
        source: s,
        batches: [[seed], [gone, again, up]],
      },
      {
        name: "the same batch, shuffled",
        source: s,
        batches: [[seed], [up, again, gone]],
      },
      { name: "short-lived row in one batch", source: t, batches: [[a, b, c]] },
      {
        name: "short-lived row, shuffled and repeated",
        source: t,
        batches: [[c, b, a, b]],
      },
    ];
  },
  reference: {
    setup: mirrorSetup("id", "bigint"),
    apply: mirrorApply("id", "bigint") + publish("teams", columns),
  },
  knownBad: [
    {
      name: "newest upsert per key, then every delete",
      setup: "",
      apply: `
INSERT INTO teams (id, name, seats)
SELECT DISTINCT ON (after->>'id')
  (after->>'id')::bigint, after->>'name', (after->>'seats')::integer
FROM change_batch WHERE op IN ('c', 'u') ORDER BY after->>'id', lsn DESC
ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, seats = EXCLUDED.seats;
DELETE FROM teams WHERE id IN
  (SELECT (before->>'id')::bigint FROM change_batch WHERE op = 'd');`,
    },
  ],
};
