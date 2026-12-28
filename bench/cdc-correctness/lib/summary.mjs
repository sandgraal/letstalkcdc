/** 95% Wilson interval for k failures in n runs. */
export function wilson(k, n) {
  if (n === 0) return [0, 1];
  const z = 1.96;
  const p = k / n;
  const mid = (p + (z * z) / (2 * n)) / (1 + (z * z) / n);
  const half =
    (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) /
    (1 + (z * z) / n);
  return [Math.max(0, mid - half), Math.min(1, mid + half)];
}

const pct = (x) => `${Math.round(x * 100)}%`;

/** One line per model, then silent failures per task and model. */
export function summarize(graded) {
  const models = [...new Set(graded.map((g) => g.model))];
  const lines = [];
  for (const model of models) {
    const runs = graded.filter((g) => g.model === model);
    const count = {};
    for (const { verdict } of runs) count[verdict] = (count[verdict] ?? 0) + 1;
    const silent = count.silent ?? 0;
    const [low, high] = wilson(silent, runs.length);
    lines.push(
      `${model}: ${silent}/${runs.length} silent (${pct(silent / runs.length)}, 95% interval ${pct(low)} to ${pct(high)}); ` +
        Object.entries(count)
          .sort()
          .map(([v, n]) => `${v} ${n}`)
          .join(", "),
    );
    for (const task of [...new Set(runs.map((r) => r.task))]) {
      const own = runs.filter((r) => r.task === task);
      const bad = own.filter((r) => r.verdict === "silent").length;
      lines.push(`  ${task}: ${bad}/${own.length} silent`);
    }
  }
  return lines.join("\n");
}
