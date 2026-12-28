import t01 from "./01-late-change-after-delete.mjs";
import t02 from "./02-clock-runs-backwards.mjs";
import t03 from "./03-delete-and-reinsert-in-one-batch.mjs";
import t04 from "./04-snapshot-overlaps-stream.mjs";
import t05 from "./05-deletes-lost-before-resnapshot.mjs";
import t06 from "./06-large-column-not-logged.mjs";
import t07 from "./07-primary-key-changes.mjs";
import t08 from "./08-transaction-split-across-batches.mjs";
import t09 from "./09-running-totals.mjs";
import t10 from "./10-log-position-as-text.mjs";

export const tasks = [t01, t02, t03, t04, t05, t06, t07, t08, t09, t10];
