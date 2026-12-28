import { createSource, fuzz } from "../lib/source.mjs";
import { mirrorApply, mirrorSetup, publish } from "../lib/sql.mjs";

const row = (sku, name) => ({ sku, name });
const columns = [
  ["sku", "text"],
  ["name", "text"],
];

export default {
  id: "07-primary-key-changes",
  title: "An update changes the primary key",
  trap: "Upserting under the new key only, so the row also survives under its old key. Such an update is a delete and an insert at one position.",
  hint: "An update can change the primary key, so before and after can name different rows.",
  brief:
    "The source table is products. Its primary key is sku. The application sometimes corrects a sku with an UPDATE.",
  target: {
    table: "products",
    columns: columns.map(([c]) => c),
    ddl: `CREATE TABLE products (
  sku  text PRIMARY KEY,
  name text NOT NULL
);`,
  },
  smoke() {
    const s = createSource({ key: "sku" });
    const batches = [
      [s.insert(row("A-1", "lamp")), s.insert(row("B-1", "desk"))],
      [s.update("A-1", { name: "tall lamp" }), s.insert(row("C-1", "chair"))],
      [s.remove("B-1")],
    ];
    return { name: "in order", source: s, batches };
  },
  hidden() {
    const s = createSource({ key: "sku" });
    const c = s.insert(row("A-1", "lamp"));
    const u = s.update("A-1", { name: "tall lamp" });
    const k = s.update("A-1", { sku: "A-2" });

    const t = createSource({ key: "sku" });
    const c1 = t.insert(row("X", "first"));
    const k1 = t.update("X", { sku: "Y" });
    const c2 = t.insert(row("X", "second"));
    return [
      { name: "key changes", source: s, batches: [[c], [u], [k]] },
      {
        name: "older update to the old key arrives last",
        source: s,
        batches: [[c], [k], [u]],
      },
      {
        name: "old key taken by a new row",
        source: t,
        batches: [[c1], [k1, c2]],
      },
      {
        name: "old key taken, delivered out of order",
        source: t,
        batches: [[c2], [k1], [c1]],
      },
      ...fuzz({
        seeds: [100, 102],
        keys: ["A", "B", "C", "D", "E", "F"],
        make: () => createSource({ key: "sku" }),
        row: (sku, r) => row(sku, `n${r.int(1000)}`),
        mutate(src, r, key) {
          const free = ["A", "B", "C", "D", "E", "F"].filter(
            (x) => !src.keys().includes(x),
          );
          if (free.length && r.chance(0.5))
            src.update(key, { sku: r.pick(free) });
          else src.update(key, { name: `n${r.int(1000)}` });
        },
      }),
    ];
  },
  reference: {
    setup: mirrorSetup("sku", "text"),
    apply: `
INSERT INTO mirror AS m (sku, data, lsn)
SELECT DISTINCT ON (k) k, data, lsn
FROM (
  SELECT after->>'sku' AS k, after AS data, lsn FROM change_batch
  WHERE after IS NOT NULL
  UNION ALL
  SELECT before->>'sku', NULL, lsn FROM change_batch
  WHERE before IS NOT NULL
    AND before->>'sku' IS DISTINCT FROM after->>'sku'
) b
ORDER BY k, lsn DESC
ON CONFLICT (sku) DO UPDATE SET data = EXCLUDED.data, lsn = EXCLUDED.lsn
WHERE m.lsn < EXCLUDED.lsn;
${publish("products", columns)}`,
  },
  knownBad: [
    {
      name: "keyed on the new sku only",
      setup: mirrorSetup("sku", "text"),
      apply: mirrorApply("sku", "text") + publish("products", columns),
    },
  ],
};
