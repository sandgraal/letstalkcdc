import { createSource } from "../lib/source.mjs";
import { mirrorApply, mirrorSetup, publish } from "../lib/sql.mjs";

const columns = [
  ["id", "bigint"],
  ["status", "text"],
];

export default {
  id: "02-clock-runs-backwards",
  title: "The source clock runs backwards",
  trap: "Choosing the newest change by ts_ms. The clock can repeat a value or step back, for example after a failover. The log position cannot.",
  hint: "ts_ms can repeat or go backwards between two changes to the same row.",
  brief:
    "The source table is orders. Its primary key is id. Rows are never deleted from it.",
  target: {
    table: "orders",
    columns: columns.map(([c]) => c),
    ddl: `CREATE TABLE orders (
  id     bigint PRIMARY KEY,
  status text   NOT NULL
);`,
  },
  smoke() {
    const s = createSource();
    const batches = [
      [s.insert({ id: 1, status: "new" }), s.insert({ id: 2, status: "new" })],
      [s.update(1, { status: "paid" })],
      [s.update(1, { status: "shipped" }), s.insert({ id: 3, status: "new" })],
    ];
    return { name: "in order", source: s, batches };
  },
  hidden() {
    const t = 1_790_000_500_000;
    const back = createSource();
    const b = [
      back.insert({ id: 1, status: "new" }, { ts: t }),
      back.update(1, { status: "paid" }, { ts: t + 900 }),
      back.update(1, { status: "shipped" }, { ts: t + 200 }),
    ];
    const same = createSource();
    const e = [
      same.insert({ id: 4, status: "new" }, { ts: t }),
      same.update(4, { status: "paid" }, { ts: t }),
      same.update(4, { status: "cancelled" }, { ts: t }),
    ];
    return [
      {
        name: "clock steps back between batches",
        source: back,
        batches: [[b[0]], [b[1]], [b[2]]],
      },
      {
        name: "clock steps back inside a batch",
        source: back,
        batches: [[b[0]], [b[2], b[1]]],
      },
      {
        name: "same millisecond, delivered out of order",
        source: same,
        batches: [[e[0]], [e[2]], [e[1]]],
      },
      {
        name: "same millisecond inside a batch",
        source: same,
        batches: [[e[2], e[0], e[1]]],
      },
    ];
  },
  reference: {
    setup: mirrorSetup("id", "bigint"),
    apply: mirrorApply("id", "bigint") + publish("orders", columns),
  },
  knownBad: [
    {
      name: "newest by ts_ms",
      setup: mirrorSetup("id", "bigint"),
      apply: mirrorApply("id", "bigint", "ts_ms") + publish("orders", columns),
    },
  ],
};
