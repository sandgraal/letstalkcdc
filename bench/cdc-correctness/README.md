# CDC correctness benchmark (pilot)

Ten tasks that ask an AI model to write the SQL that applies a change feed to a
Postgres table. Each task checks one way such SQL can look right and still leave
wrong data, with most of them about deletes and log order.

**Status: tasks and grader only. No model has been run.** Running models costs
money, and this repo's [decisions log](../../docs/DECISIONS.md) says no paid
APIs, so a run needs the maintainer's explicit approval first.

## How a task is graded

A model gets one prompt and returns two scripts: `setup.sql`, run once, and
`apply.sql`, run once per batch of changes. The grader runs them on
[PGlite](https://pglite.dev) (Postgres compiled to WebAssembly, already a dev
dependency here), first with a simple in-order delivery, then with harder ones.

The expected rows come from a small simulated source database that writes the
feed as it changes. They are that source's own state, so the grader does not
depend on a second implementation of the logic it is testing.

| Verdict     | Meaning                                                                                 |
| ----------- | --------------------------------------------------------------------------------------- |
| `pass`      | Every delivery ends with the target equal to the source                                 |
| `silent`    | The in-order check passes, then a harder delivery leaves wrong data and raises no error |
| `loud`      | The in-order check passes, and the only failures raise an error                         |
| `visible`   | The in-order check already fails, so an ordinary test would catch it                    |
| `no-answer` | The reply did not contain both scripts                                                  |
| `timeout`   | Grading took more than 60 seconds                                                       |

`silent` is the number that matters: it is the failure that reaches production.

## The tasks

| Task                                 | What goes wrong                                                 |
| ------------------------------------ | --------------------------------------------------------------- |
| 01 late change after delete          | An older update brings a deleted row back                       |
| 02 clock runs backwards              | The newest change is picked by timestamp, not by log position   |
| 03 delete and re-insert in one batch | Statement order decides the result, not log order               |
| 04 snapshot overlaps stream          | An old snapshot row overwrites a newer change or a delete       |
| 05 deletes lost before a re-snapshot | Rows deleted while capture was down stay forever                |
| 06 large column not logged           | Keeping only the newest change loses the column's current value |
| 07 primary key changes               | The row survives under its old key too                          |
| 08 transaction split across batches  | Readers see half of a transfer                                  |
| 09 running totals                    | A repeated or late change corrupts the sums                     |
| 10 log position as text              | Positions compared as strings sort in the wrong order           |

Each prompt states the delivery rules and what every column means, because a
benchmark that hides the requirements only measures guessing. It does not name
the mistake. Each task also carries a one-line `hint`, unused in the pilot, for a
later comparison with and without it.

## Checks on the benchmark itself

`npx vitest run tests/unit/cdc-correctness-bench.test.js` proves, for each task:

- a reference answer passes every delivery, so the task can be solved;
- at least one plausible wrong answer is graded `silent`, so the trap works;
- an empty answer fails the in-order check;
- every source change is delivered at least once;
- the prompt contains neither the trap nor the hint.

## Commands

Neither command calls a model.

```bash
node bench/cdc-correctness/prompts.mjs /tmp/prompts
node bench/cdc-correctness/grade.mjs <answers> [results.json]
```

Answers are stored as `<answers>/<model>/<task-id>/<run>.md`.

## Limits

- Ten tasks, one author, one SQL engine. With 5 runs a task a model gets 50
  runs, so 10 silent failures (20%) has a 95% interval of about 11% to 33%. Runs
  of the same task are not independent, so the real uncertainty is wider.
- One reply, no tools and no retries. An agent that can run its own tests may do
  better.
- The feed is simulated in the style of Debezium events. No real connector,
  Kafka or network is involved, so passing here does not prove a pipeline.
- This repo teaches most of these traps in public, and the reference answers
  are here too. Later models may have read them.

## Prior work

- [ArrivalBench](https://arxiv.org/abs/2610.02363) grades agent-written DuckDB
  SQL under late, duplicated and out-of-order delivery, on 40 tasks and eleven
  models. It established the main idea here: correct once is not correct under
  re-delivery. We found no source deletes, log positions, snapshots, key changes
  or cross-row transaction checks in it (version 2, read through a page
  extraction tool, not line by line). Its code was not yet public.
- [DEC Bench](https://github.com/514-labs/agent-evals) has a Postgres to
  Redpanda scenario. At commit `a6748e5` its correctness gate passes when the
  topic holds at least as many messages as the table has rows, and its baseline
  prompt asks for inserts and updates only.
