/**
 * A tiny in-memory source database. It applies real changes to a Map and
 * writes a change feed as it goes, so the expected answer is the source's own
 * final state, never a second replay of the feed.
 */

export const UNAVAILABLE = "__debezium_unavailable_value";

const bigintLsn = (n) => n;
/** Postgres text form, for example 268435488 -> "0/10000020". */
export const textLsn = (n) =>
  `${Math.floor(n / 2 ** 32).toString(16)}/${(n % 2 ** 32).toString(16)}`.toUpperCase();

export function createSource({
  key = "id",
  fullBefore = false,
  startLsn = 1000,
  step = 40,
  formatLsn = bigintLsn,
} = {}) {
  const rows = new Map();
  const log = [];
  let lsn = startLsn;
  let clock = 1_790_000_000_000;

  const image = (row) => (fullBefore ? { ...row } : { [key]: row[key] });
  const emit = (event, { ts, lost = false } = {}) => {
    lsn += step;
    clock += 1000;
    const full = {
      op: event.op,
      lsn: formatLsn(event.lsn ?? lsn),
      ts_ms: ts ?? clock,
      before: event.before ?? null,
      after: event.after ?? null,
    };
    if (!lost) log.push(full);
    return full;
  };
  const existing = (k) => {
    const row = rows.get(k);
    if (!row) throw new Error(`source has no row ${k}`);
    return row;
  };

  return {
    log,
    keys: () => [...rows.keys()],
    /** Rows as the source holds them now, copied. */
    state: () => [...rows.values()].map((r) => ({ ...r })),
    /** Jump the log position, for example across a WAL boundary. */
    seek: (n) => {
      lsn = n;
    },
    insert(row, opts) {
      if (rows.has(row[key])) throw new Error(`duplicate key ${row[key]}`);
      rows.set(row[key], { ...row });
      return emit({ op: "c", after: { ...row } }, opts);
    },
    /** `unavailable` lists large columns the log leaves out of this update. */
    update(k, patch, { unavailable = [], ...opts } = {}) {
      const old = existing(k);
      const next = { ...old, ...patch };
      if (next[key] !== k && rows.has(next[key])) {
        throw new Error(`duplicate key ${next[key]}`);
      }
      rows.delete(k);
      rows.set(next[key], next);
      const after = { ...next };
      for (const col of unavailable) {
        if (col in patch) throw new Error(`${col} changed, so it is logged`);
        after[col] = UNAVAILABLE;
      }
      return emit({ op: "u", before: image(old), after }, opts);
    },
    remove(k, opts) {
      const old = existing(k);
      rows.delete(k);
      return emit({ op: "d", before: image(old) }, opts);
    },
    /** One `r` event per current row, all at a single log position. */
    snapshot({ end = false } = {}) {
      lsn += step;
      const at = lsn;
      const events = [...rows.values()].map((r) =>
        emit({ op: "r", lsn: at, after: { ...r } }),
      );
      if (end) events.push(emit({ op: "snapshot_end", lsn: at }));
      return events;
    },
  };
}

/** Small seeded generator (mulberry32), so every run sees the same feed. */
export function rng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    chance: (p) => next() < p,
    int: (n) => Math.floor(next() * n),
    pick: (list) => list[Math.floor(next() * list.length)],
  };
}

/**
 * Deliver a whole log at least once: some events late, some twice, and in no
 * particular order inside a batch.
 */
export function scramble(log, random, batchSize = 5) {
  const count = Math.ceil(log.length / batchSize) + 2;
  const batches = Array.from({ length: count }, () => []);
  log.forEach((event, i) => {
    const home = Math.floor(i / batchSize);
    const later = () => home + random.int(count - home);
    const first = random.chance(0.3) ? later() : home;
    batches[first].push(event);
    if (random.chance(0.3)) batches[later()].push(event);
  });
  for (const batch of batches) {
    for (let i = batch.length - 1; i > 0; i--) {
      const j = random.int(i + 1);
      [batch[i], batch[j]] = [batch[j], batch[i]];
    }
  }
  return batches.filter((b) => b.length > 0);
}

/**
 * Seeded schedules: random inserts, updates and deletes, then `scramble`.
 * `mutate(source, random, key)` makes one update.
 */
export function fuzz({ seeds, keys, make, row, mutate, events = 40 }) {
  return seeds.map((seed) => {
    const random = rng(seed);
    const source = make();
    while (source.log.length < events) {
      const live = source.keys();
      const free = keys.filter((k) => !live.includes(k));
      if (free.length && (live.length < 2 || random.chance(0.3))) {
        source.insert(row(random.pick(free), random));
      } else if (random.chance(0.3)) {
        source.remove(random.pick(live));
      } else {
        mutate(source, random, random.pick(live));
      }
    }
    return {
      name: `seeded mix ${seed}`,
      source,
      batches: scramble(source.log, random),
    };
  });
}
