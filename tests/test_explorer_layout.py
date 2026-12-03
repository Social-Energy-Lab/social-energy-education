"""The explorer's network moves like the public site's hero: one layout, kept in two places.

The explorer ships its own static/ directory (deploy packs only that), so it carries a copy of
the site's layout.js. This keeps the copy identical; layout.test.mjs tests the behaviour."""

from pathlib import Path

SRC = Path(__file__).resolve().parents[1] / "src" / "social_energy"


def test_the_explorer_layout_is_the_site_layout():
    site = (SRC / "site" / "static" / "layout.js").read_bytes()
    explorer = (SRC / "explorer" / "static" / "layout.js").read_bytes()
    assert explorer == site, "copy site/static/layout.js to explorer/static/layout.js"
