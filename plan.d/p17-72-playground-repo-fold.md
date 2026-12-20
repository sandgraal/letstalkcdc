item: P17-72
action: add
phase: Phase 17
section: Handoff kit follow-ups

- [x] **P17-72 · Finish folding the standalone playground repo into `playground/`.** Outcome: the archived `sandgraal/Lets-Talk-CDC-Change-Feed-Playground` history (785 commits, up to `aef73b9`) is grafted in by a no-change merge commit, which only survives if the PR is merged with a merge commit, not squashed; playground docs and metadata stop pointing at the archived repo; `npm run harness:history` works again (it read the old repo's `harness-nightly.yml` and imported `adm-zip`, which PR 320 removed). Size: S. Role: `implementer`. Needs: none.
