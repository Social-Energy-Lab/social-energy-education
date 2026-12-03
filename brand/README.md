# Brand: the membrane logo

The Social Energy Lab logo is a membrane: one ring whose thickness changes around it.
It is heavy at the upper left and thins to a hairline on the opposite side. Colour is the
**Aurora** fade, `#2B4FF0` → `#B5179E` → `#F4511E`, running from the thick side to the thin side.
The name is set in [Manrope](https://fonts.google.com/specimen/Manrope) ExtraBold.

The animation (17.5 s, loops seamlessly) tells the idea in four phases:

1. **Breathe:** the whole membrane swells and thins at once.
2. **Shift:** energy travels around it, thicker here and thinner there.
3. **Meet:** three similar rings arrive and trade places, each pair turning around the other.
   Where two come close, their membranes thin and open.
4. **Become:** whoever ends in the middle settles into the logo, and the name appears.

## Files

| File | What it is |
|---|---|
| `render.py` | Renders the animation to MP4 (for slides) and the settled logo to PNG |
| `canvas/animation.dc.html` | The animation as built on the design canvas, with a palette switcher |
| `canvas/logo.dc.html` | The logo sheet: the mark in six palettes, small sizes, on dark |

The `.dc.html` files are the source of the claude.ai design canvas the logo was designed on.
They need that canvas's runtime to run, so keep them as the reference for the motion and shapes.
`render.py` ports the same motion to Python. If you change the motion, change both.

The rendered MP4 and PNG are not kept in git: the perimeter check refuses `.mp4`, and they
regenerate in seconds.

## Render

Needs `uv` and `ffmpeg`. The first run downloads Manrope (SIL Open Font License) into
`brand/.cache/`, which git ignores.

```sh
uv run brand/render.py --out ~/Downloads/social-energy-lab
uv run brand/render.py --out out --size 1080x1080 --palette sun
```

Options: `--size WIDTHxHEIGHT` (default `1920x1080`), `--fps` (default 30), and `--palette`, one
of `aurora` (the chosen one), `sun`, `ember`, `dusk`, `citrus` or `blue` (the alternatives tried).

To put the video in PowerPoint: Insert › Video › This Device. Then on the Playback tab, set Start
to "Automatically" and tick "Loop until Stopped". The background is white, so the video sits
seamlessly on a white slide.
