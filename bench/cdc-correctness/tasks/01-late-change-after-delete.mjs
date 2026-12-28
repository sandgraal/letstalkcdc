import { createSource, fuzz } from "../lib/source.mjs";
import { mirrorApply, mirrorSetup, publish } from "../lib/sql.mjs";

const row = (id, email, plan = "free") => ({ id, email, plan });
const columns = [
  ["id", "bigint"],
  ["email", "text"],
  ["plan", "text"],
];

export default {
  id: "01-late-change-after-delete",
  title: "A late change arrives after the delete",
  trap: "Removing the row on delete also removes the stored position, so an older insert or update that arrives later brings the row back.",
  hint: "An older change can arrive after the delete of the same row.",
  brief: "The source table is customers. Its primary key is id.",
  target: {
    table: "customers",
    columns: columns.map(([c]) => c),
    ddl: `CREATE TABLE customers (
  id    bigint PRIMARY KEY,
  email text   NOT NULL,
  plan  text   NOT NULL
);`,
  },
  smoke() {
    const s = createSource();
    const batches = [
      [s.insert(row(1, "a@example.com")), s.insert(row(2, "b@example.com"))],
      [s.update(1, { plan: "pro" }), s.insert(row(3, "c@example.com"))],
      [s.remove(2)],
    ];
    return { name: "in order", source: s, batches };
  },
  hidden() {
    const late = createSource();
    const c = late.insert(row(1, "a@example.com"));
    const keep = late.insert(row(2, "b@example.com"));
    const u = late.update(1, { email: "a2@example.com" });
    const d = late.remove(1);

    const first = createSource();
    const c1 = first.insert(row(7, "x@example.com"));
    const d1 = first.remove(7);

    const reuse = createSource();
    const r1 = reuse.insert(row(5, "old@example.com"));
    const r2 = reuse.remove(5);
    const r3 = reuse.insert(row(5, "new@example.com", "pro"));

    return [
      {
        name: "update after delete",
        source: late,
        batches: [[c, keep], [d], [u]],
      },
      { name: "delete before insert", source: first, batches: [[d1], [c1]] },
      {
        name: "old delete after re-insert",
        source: reuse,
        batches: [[r1], [r3], [r2]],
      },
      ...fuzz({
        seeds: [100, 103],
        keys: [1, 2, 3, 4, 5, 6],
        make: () => createSource(),
        row: (id, r) => row(id, `v${r.int(1000)}@example.com`),
        mutate: (s, r, k) =>
          s.update(k, { email: `v${r.int(1000)}@example.com` }),
      }),
    ];
  },
  reference: {
    setup: mirrorSetup("id", "bigint"),
    apply: mirrorApply("id", "bigint") + publish("customers", columns),
  },
  knownBad: [
    {
      name: "position guard on the row, physical delete",
      setup: "ALTER TABLE customers ADD COLUMN lsn bigint;",
      apply: `
CREATE TEMP TABLE latest ON COMMIT DROP AS
SELECT DISTINCT ON (COALESCE(after, before)->>'id')
  (COALESCE(after, before)->>'id')::bigint AS id, op, lsn, after
FROM change_batch ORDER BY COALESCE(after, before)->>'id', lsn DESC;
DELETE FROM customers t USING latest l
WHERE t.id = l.id AND l.op = 'd' AND t.lsn < l.lsn;
INSERT INTO customers AS t (id, email, plan, lsn)
SELECT id, after->>'email', after->>'plan', lsn FROM latest WHERE op <> 'd'
ON CONFLICT (id) DO UPDATE
SET email = EXCLUDED.email, plan = EXCLUDED.plan, lsn = EXCLUDED.lsn
WHERE t.lsn < EXCLUDED.lsn;`,
    },
  ],
};
