import { createSource, fuzz, UNAVAILABLE } from "../lib/source.mjs";

const row = (id, title, body) => ({ id, title, body });

const setup = `
CREATE TABLE mirror (
  id bigint PRIMARY KEY,
  title text, live boolean, lsn bigint NOT NULL,
  body text, body_lsn bigint NOT NULL
);`;

const publish = `
DELETE FROM articles;
INSERT INTO articles SELECT id, title, body FROM mirror
WHERE live AND body IS NOT NULL;`;

export default {
  id: "06-large-column-not-logged",
  title: "A large column the log leaves out",
  trap: "Keeping only the newest change per row. When that change omits the large column, the value set by an earlier change is lost.",
  hint: "The newest change to a row may omit body while an older change in the same or a later batch carries its current value.",
  brief: `The source table is articles. Its primary key is id. The column body is large. When an update does not change body, the log does not contain its value, and after.body holds the string ${UNAVAILABLE} instead.`,
  target: {
    table: "articles",
    columns: ["id", "title", "body"],
    ddl: `CREATE TABLE articles (
  id    bigint PRIMARY KEY,
  title text   NOT NULL,
  body  text   NOT NULL
);`,
  },
  smoke() {
    const s = createSource();
    const unavailable = ["body"];
    const batches = [
      [s.insert(row(1, "one", "text 1")), s.insert(row(2, "two", "text 2"))],
      [s.update(1, { title: "ONE" }, { unavailable })],
      [s.update(1, { body: "text 1b" }), s.remove(2)],
    ];
    return { name: "in order", source: s, batches };
  },
  hidden() {
    const unavailable = ["body"];
    const s = createSource();
    const c = s.insert(row(1, "one", "first"));
    const b = s.update(1, { body: "second" });
    const t = s.update(1, { title: "ONE" }, { unavailable });
    return [
      {
        name: "body change, then title change, in one batch",
        source: s,
        batches: [[c], [b, t]],
      },
      {
        name: "insert and title change in one batch",
        source: s,
        batches: [[c, b, t]],
      },
      {
        name: "body change arrives after the title change",
        source: s,
        batches: [[c], [t], [b]],
      },
      ...fuzz({
        seeds: [100, 101],
        keys: [1, 2, 3, 4],
        make: () => createSource(),
        row: (id, r) => row(id, `t${r.int(1000)}`, `b${r.int(1000)}`),
        mutate: (src, r, k) =>
          r.chance(0.5)
            ? src.update(k, { title: `t${r.int(1000)}` }, { unavailable })
            : src.update(k, { body: `b${r.int(1000)}` }),
      }),
    ];
  },
  reference: {
    setup,
    apply: `
INSERT INTO mirror AS m (id, title, live, lsn, body, body_lsn)
SELECT n.id, n.after->>'title', n.op <> 'd', n.lsn, b.body, COALESCE(b.lsn, 0)
FROM (
  SELECT DISTINCT ON (k) k AS id, op, lsn, after
  FROM (SELECT (COALESCE(after, before)->>'id')::bigint AS k, * FROM change_batch) x
  ORDER BY k, lsn DESC
) n
LEFT JOIN LATERAL (
  -- the newest change that says what body is; a delete says it is gone
  SELECT after->>'body' AS body, lsn FROM change_batch c
  WHERE (COALESCE(c.after, c.before)->>'id')::bigint = n.id
    AND (op = 'd' OR after->>'body' <> '${UNAVAILABLE}')
  ORDER BY lsn DESC LIMIT 1
) b ON true
ON CONFLICT (id) DO UPDATE SET
  title    = CASE WHEN EXCLUDED.lsn > m.lsn THEN EXCLUDED.title ELSE m.title END,
  live     = CASE WHEN EXCLUDED.lsn > m.lsn THEN EXCLUDED.live ELSE m.live END,
  lsn      = GREATEST(EXCLUDED.lsn, m.lsn),
  body     = CASE WHEN EXCLUDED.body_lsn > m.body_lsn THEN EXCLUDED.body ELSE m.body END,
  body_lsn = GREATEST(EXCLUDED.body_lsn, m.body_lsn);
${publish}`,
  },
  knownBad: [
    {
      name: "newest change per row, old body kept when omitted",
      setup,
      apply: `
INSERT INTO mirror AS m (id, title, live, lsn, body, body_lsn)
SELECT DISTINCT ON (k) k, after->>'title', op <> 'd', lsn,
  NULLIF(after->>'body', '${UNAVAILABLE}'), 0
FROM (SELECT (COALESCE(after, before)->>'id')::bigint AS k, * FROM change_batch) x
ORDER BY k, lsn DESC
ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, live = EXCLUDED.live,
  lsn = EXCLUDED.lsn, body = COALESCE(EXCLUDED.body, m.body)
WHERE m.lsn < EXCLUDED.lsn;
${publish}`,
    },
  ],
};
