import { createSource, textLsn } from "../lib/source.mjs";
import { mirrorApply, mirrorSetup, publish } from "../lib/sql.mjs";

const row = (id, qty) => ({ id, qty });
const columns = [
  ["id", "bigint"],
  ["qty", "integer"],
];
const make = (startLsn) => createSource({ startLsn, formatLsn: textLsn });

export default {
  id: "10-log-position-as-text",
  title: "Log positions sent as text",
  trap: "Comparing positions as strings. 0/FFFFFFD0 sorts after 1/10, and 9/0 sorts after 10/0, so newer changes look older.",
  hint: "Log positions compared as text do not sort in log order.",
  brief: "The source table is stock. Its primary key is id.",
  batchColumns: `batch_pos integer NOT NULL,
  op        text    NOT NULL,
  lsn       text    NOT NULL,
  ts_ms     bigint  NOT NULL,
  before    jsonb,
  after     jsonb`,
  target: {
    table: "stock",
    columns: columns.map(([c]) => c),
    ddl: `CREATE TABLE stock (
  id  bigint  PRIMARY KEY,
  qty integer NOT NULL
);`,
  },
  smoke() {
    const s = make(0x16b37000);
    const batches = [
      [s.insert(row(1, 5)), s.insert(row(2, 8))],
      [s.update(1, { qty: 4 }), s.insert(row(3, 1))],
      [s.remove(2)],
    ];
    return { name: "in order", source: s, batches };
  },
  hidden() {
    const cross = (name, from, to) => {
      const s = make(from);
      const c1 = s.insert(row(1, 5));
      const c2 = s.insert(row(2, 8));
      s.seek(to);
      const u = s.update(1, { qty: 4 });
      const d = s.remove(2);
      return [
        {
          name: `${name}, in order`,
          source: s,
          batches: [
            [c1, c2],
            [u, d],
          ],
        },
        { name: `${name}, in one batch`, source: s, batches: [[d, u, c2, c1]] },
        {
          name: `${name}, old changes last`,
          source: s,
          batches: [
            [u, d],
            [c1, c2],
          ],
        },
      ];
    };
    return [
      ...cross("one more digit", 0xfffff00, 0x10000000),
      ...cross("next log file set", 0xffffff00, 2 ** 32),
      ...cross("from 9 to 10", 9 * 2 ** 32 + 0xff00, 16 * 2 ** 32),
    ];
  },
  reference: {
    setup: mirrorSetup("id", "bigint", "pg_lsn"),
    apply:
      mirrorApply("id", "bigint", "lsn::pg_lsn") + publish("stock", columns),
  },
  knownBad: [
    {
      name: "positions compared as text",
      setup: mirrorSetup("id", "bigint", "text"),
      apply: mirrorApply("id", "bigint") + publish("stock", columns),
    },
  ],
};
