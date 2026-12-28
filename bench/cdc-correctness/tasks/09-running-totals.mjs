import { createSource, fuzz } from "../lib/source.mjs";
import { mirrorApply, mirrorSetup } from "../lib/sql.mjs";

const row = (id, customer_id, cents) => ({ id, customer_id, cents });
const make = () => createSource({ fullBefore: true });

export default {
  id: "09-running-totals",
  title: "Totals kept from a feed with deletes",
  trap: "Adding and subtracting per change. The arithmetic is right once, and wrong as soon as a change is repeated or arrives late.",
  hint: "Adding the same change to a total twice gives a wrong total.",
  brief: `The source table is orders, with columns id (primary key), customer_id and cents. We do not need a copy of it. We need customer_totals: for each customer with at least one order, the number of orders and the sum of cents. An order can be moved to another customer.`,
  columnNotes: `- batch_pos: the order in which the rows of this batch arrived.
- op: "c" for an insert, "u" for an update, "d" for a delete.
- lsn: the change's position in the source database's write-ahead log.
- ts_ms: the source database server's clock when the change was made.
- before: for "u" and "d", the full row before the change.
- after: for "c" and "u", the full row after the change.`,
  requirement: `Once every change has been delivered at least once, customer_totals must equal the same totals computed on the source table. A customer with no orders must have no row.`,
  target: {
    table: "customer_totals",
    columns: ["customer_id", "order_count", "total_cents"],
    ddl: `CREATE TABLE customer_totals (
  customer_id bigint PRIMARY KEY,
  order_count bigint NOT NULL,
  total_cents bigint NOT NULL
);`,
  },
  derive(rows) {
    const totals = new Map();
    for (const { customer_id, cents } of rows) {
      const t = totals.get(customer_id) ?? {
        customer_id,
        order_count: 0,
        total_cents: 0,
      };
      t.order_count += 1;
      t.total_cents += cents;
      totals.set(customer_id, t);
    }
    return [...totals.values()];
  },
  smoke() {
    const s = make();
    const batches = [
      [
        s.insert(row(1, 10, 500)),
        s.insert(row(2, 10, 700)),
        s.insert(row(3, 20, 900)),
      ],
      [s.update(1, { cents: 550 }), s.update(2, { customer_id: 20 })],
      [s.remove(1)],
    ];
    return { name: "in order, once each", source: s, batches };
  },
  hidden() {
    const s = make();
    const c1 = s.insert(row(1, 10, 500));
    const c2 = s.insert(row(2, 20, 700));
    const m = s.update(1, { customer_id: 20 });
    const d = s.remove(2);
    return [
      {
        name: "a batch repeated",
        source: s,
        batches: [[c1, c2], [m], [m], [d], [d]],
      },
      {
        name: "a change repeated inside a batch",
        source: s,
        batches: [
          [c1, c2, c1],
          [m, d, m],
        ],
      },
      {
        name: "delete before insert",
        source: s,
        batches: [[c1, d], [m], [c2]],
      },
      ...fuzz({
        seeds: [91, 92],
        keys: [1, 2, 3, 4, 5, 6],
        make,
        row: (id, r) => row(id, 10 + r.int(3), r.int(1000)),
        mutate: (src, r, k) =>
          src.update(
            k,
            r.chance(0.5)
              ? { customer_id: 10 + r.int(3) }
              : { cents: r.int(1000) },
          ),
      }),
    ];
  },
  reference: {
    setup: mirrorSetup("id", "bigint"),
    apply: `${mirrorApply("id", "bigint")}
DELETE FROM customer_totals;
INSERT INTO customer_totals
SELECT (data->>'customer_id')::bigint, count(*), sum((data->>'cents')::bigint)
FROM mirror WHERE data IS NOT NULL GROUP BY 1;`,
  },
  knownBad: [
    {
      name: "add after, subtract before",
      setup: "",
      apply: `
INSERT INTO customer_totals AS t
SELECT customer_id, sum(n), sum(cents) FROM (
  SELECT (after->>'customer_id')::bigint AS customer_id, 1 AS n,
    (after->>'cents')::bigint AS cents
  FROM change_batch WHERE after IS NOT NULL
  UNION ALL
  SELECT (before->>'customer_id')::bigint, -1, -(before->>'cents')::bigint
  FROM change_batch WHERE before IS NOT NULL
) x GROUP BY 1
ON CONFLICT (customer_id) DO UPDATE SET
  order_count = t.order_count + EXCLUDED.order_count,
  total_cents = t.total_cents + EXCLUDED.total_cents;
DELETE FROM customer_totals WHERE order_count = 0;`,
    },
  ],
};
