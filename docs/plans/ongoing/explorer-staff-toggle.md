# Explorer: a staff switch

**Priority:** medium — lets the team see where the adults were, without changing any analysis number
**Gate:** blocked:Álvaro decides when to merge; the branch `feat/explorer-staff-toggle` is held on purpose (2026-12-03)
**Next:** Álvaro and Mahdi try the switch on the real bundle and say whether staff should stay one grey group or take their course's colour

**Goal:** the team explorer can show the staff who consented to the beacons (course leaders, the
academy leaders, the rest of the academy team) next to the participants, behind one switch that
is off by default, so the default view stays the participants-only data every analysis uses.

## Design

- **The export carries them, the app hides them.** `explorer_export.py` makes every spine person
  with `beacons` consent a node, and passes the non-participants as `BundleInput.staff`. The
  bundle marks each with `"staff": true` in `meta["nodes"]`, without a course. Staff are refused
  outside a team or synthetic bundle; the public site never reads this bundle.
- **Two copies of the tables in the browser.** `model.staffContext` keeps the decoded bundle as it
  is (`bAll`) and without every row that touches a staff node (`bPart`, `model.withoutNodes`).
  The switch swaps which one `ctx.b` points at. Off, the views read exactly the participants-only
  bundle the export used to write (checked against the earlier real bundle: same rows, same ties
  series).
- **What staff bring, when shown.** Network: hollow grey rings homed in the middle, with their
  ties and presses. Frame: their rows, labelled "staff". Course mixing: a staff row and column;
  the cross-course line stays participants only. Zones and tags heard: counted. Presses: drawn and
  counted.
- **Averages stay per participant.** Ties per participant (strips) and close others at a press
  (presses) are over participants only; a staff member counts only as someone a participant is
  near (`counted` in `tiesSeries` and `companyByPhase`).
- **No person page for staff.** The person view lists participants only, and the export gives
  staff only the self-report module: no survey, interview, EDA, age or gender.
- **Links keep the switch** (`staff=1`). The classic page never shows staff.

## Open

- One grey group, or course leaders in their course's colour? The spine has a course for some
  staff; the export currently drops it. `[unknown: should a course leader's ties count as
  inside their course in the mixing grid?]`
- Merge after `feat/explorer-network-like-site`, which rewrites `views/network.js`: the staff
  changes there (hidden nodes, hollow rings, legend item) will need carrying over.
