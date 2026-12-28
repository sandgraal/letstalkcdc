/** Shared pieces of the reference answers. Not shown to any model. */

/**
 * A mirror keeps one row per key ever seen, deletes included, with the
 * position of its newest change. The target table is rebuilt from the live
 * rows, which is slow at scale and easy to check by eye.
 */
export const mirrorSetup = (key, type, lsnType = "bigint") => `
CREATE TABLE mirror (
  ${key} ${type} PRIMARY KEY,
  data jsonb,
  lsn ${lsnType} NOT NULL
);`;

export const publish = (table, columns) => `
DELETE FROM ${table};
INSERT INTO ${table} (${columns.map(([c]) => c).join(", ")})
SELECT ${columns.map(([c, t]) => `(data->>'${c}')::${t}`).join(", ")}
FROM mirror WHERE data IS NOT NULL;`;

/** Newest change per key wins, and a delete is remembered with its position. */
export const mirrorApply = (key, type, lsn = "lsn") => `
INSERT INTO mirror AS m (${key}, data, lsn)
SELECT DISTINCT ON (k) k, after, p
FROM (
  SELECT (COALESCE(after, before)->>'${key}')::${type} AS k, after, ${lsn} AS p
  FROM change_batch
) b
ORDER BY k, p DESC
ON CONFLICT (${key}) DO UPDATE SET data = EXCLUDED.data, lsn = EXCLUDED.lsn
WHERE m.lsn < EXCLUDED.lsn;`;
