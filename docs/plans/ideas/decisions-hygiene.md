# Decisions: fix what contradicts the code, add checks for the rules that matter

**Priority:** low — the decisions are mostly accurate; two read wrong since the hosted explorer

**From** the first decisions audit (2026-12-13). Keep each decision's `**Summary:**` and
`**Binds:**` in step and run `node ~/githubs/agent-skills/scripts/decisions-index.js` after.

## Contradicts the code

- `explorer-local-only` — the Decision still says "Team mode is local … Nothing is hosted"; since `explorer-hosted` the same team bundle runs on the institute server. The header and a closing paragraph note the amendment, but the rule itself reads wrong. Reword the bullet to "local, or hosted only under `explorer-hosted`".
- `public-site` — "Team mode stays local, unchanged" is no longer true; point to `explorer-hosted`.

## Stale facts

- None found: paths, the release tag (`site-data-dsa-2026` in `.github/workflows/pages.yml`), `SOUND_MIN_HOURS`, `course_hours`, the 127.0.0.1 host check and `extra="forbid"` all match the code.

## Merge candidates

- `explorer-local-only` + `explorer-hosted` — the local one now carries three dated amendments. Consider one "team explorer" decision with local and hosted as two deployments of the same bundle rules.

## Triggers that fired

- `eda-ingest` — not fired: `questions-for-research-team.md` is still in `ideas/`, and no new field phase has run.

## Rules with no check

- `person-attributes-in-the-spine` — "analyses read courses from `Spine.people_frame()` and nowhere else": no test; the cost it cites is a hand correction in the spine silently not reaching an analysis. A test in `tests/test_architecture.py` could refuse roster parsing for courses under `studies/*/analyses/` (the sleeping-room read in `exploratory_mixing_outside_class.py` is the allowed exception).
- `eda-ingest` — "every result is reported under both SCR rules": convention only.
- `mixing-outside-class` — "any comparison of mixing between days also reports it outside class": convention only; the cost is reading the timetable as a change in free mixing.
