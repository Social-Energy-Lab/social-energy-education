# Explorer: a staff switch

**Priority:** medium — lets the team see where the adults were, without changing any analysis number
**Gate:** blocked:Álvaro and Mahdi try the switch on the real bundle, re-exported with staff (merged 2026-12-04; recheck 2026-12-18)
**Next:** re-export the served bundle from main; Álvaro and Mahdi try the switch; staff stay one grey group (decided 2026-12-09), so nothing is left to build and the plan retires after their try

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
  series). Hidden staff take no part in the network layout (`Sim.step`'s `active`), so it is the
  participants-only one.
- **What staff bring, when shown.** Network: hollow rings homed in the middle, with their
  ties and presses. Frame: their rows, labelled "staff". Course mixing: a staff row and column;
  the cross-course line stays participants only. Zones and tags heard: counted. Presses: drawn and
  counted.
- **Averages stay per participant.** Ties per participant (strips) and close others at a press
  (presses) are over participants only; a staff member counts only as someone a participant is
  near (`counted` in `tiesSeries` and `companyByPhase`).
- **No person page for staff.** The person view lists participants only, and the export gives
  staff only the self-report module: no survey, interview, EDA, age or gender.
- **Links keep the switch** (`staff=1`).

## Open

- ~~One grey group, or course leaders in their course's colour?~~ **Decided (Álvaro, 2026-12-09,
  /advance decision 26): one grey group.** Nothing to build; the export keeps dropping staff
  courses, and the mixing grid's «within course» stays participants only.
