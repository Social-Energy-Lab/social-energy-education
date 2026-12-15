# /// script
# requires-python = ">=3.12"
# dependencies = ["pycairo>=1.25", "pillow>=10"]
# ///
"""Render the Social Energy Lab membrane animation to an MP4 (for slides) and a PNG of the logo.

The motion is the same as the design canvas artboard in brand/canvas/animation.dc.html:
breathe, shift, meet (others arrive and trade places), become (settle into the logo).
Needs ffmpeg on PATH. Downloads the Manrope font (SIL OFL) into brand/.cache on first run.

    uv run brand/render.py --out ~/Downloads/social-energy-lab
    uv run brand/render.py --out out --palette sun --size 1080x1080 --fps 60
"""

import argparse
import math
import subprocess
import urllib.request
from pathlib import Path

import cairo
from PIL import Image, ImageDraw, ImageFont

DUR = 17.5
TAU = math.pi * 2
INK = "#1F1410"
PALETTES = {
    "aurora": ["#2B4FF0", "#B5179E", "#F4511E"],
    "sun": ["#D7191C", "#F25C05", "#FFB627"],
    "ember": ["#8E0F1A", "#D62828", "#F77F00"],
    "dusk": ["#C2185B", "#F4511E", "#FFA000"],
    "citrus": ["#FF3D3D", "#FF7E5F", "#FFC371"],
    "blue": ["#0000FF", "#2B4FF0", "#6A8BFF"],
}
FONT_URL = "https://github.com/google/fonts/raw/main/ofl/manrope/Manrope%5Bwght%5D.ttf"
FONT_PATH = Path(__file__).parent / ".cache" / "Manrope.ttf"


def hexrgb(h):
    return tuple(int(h[i : i + 2], 16) / 255 for i in (1, 3, 5))


def sm(x):
    c = min(1, max(0, x))
    return c * c * (3 - 2 * c)


def lerp(a, b, e):
    return a + (b - a) * e


def ring_pts(cx, cy, R, tf, n=220):
    pts = []
    for k in range(n):
        a = k / n * TAU
        t = max(1.4, tf(a))
        pts.append((a, R + t / 2, max(0.5, R - t / 2)))
    outer = [(cx + p[1] * math.cos(p[0]), cy + p[1] * math.sin(p[0])) for p in pts]
    inner = [(cx + p[2] * math.cos(p[0]), cy + p[2] * math.sin(p[0])) for p in reversed(pts)]
    return outer, inner


def scene(T):
    breath_on = 1 - sm((T - 4) / 1.2)
    br = 0.5 - 0.5 * math.cos(TAU * T / 2.2)
    wave = sm((T - 4) / 1.2) * (1 - sm((T - 13) / 2))
    meet = sm((T - 8) / 1.6)
    settle = sm((T - 13) / 2.4)
    intro = 1 - sm(T / 0.9)
    hold = max(settle, intro)
    zoom_out = sm((T - 7.6) / 1.6) * (1 - settle)
    z = lerp(1, 0.7, zoom_out)
    tt = max(0, T - 8)
    circles = [(110, 0.0), (100, 1.7), (104, 3.1), (96, 4.6)]
    rot = -math.pi / 2 + 0.16 * tt

    events = [(9.5, 10.9, 0, 1), (11.3, 12.7, 0, 2)]
    # while two trade places, the others step back to make room
    room = {}
    for t0, t1, sa, sb in events:
        if t0 <= T < t1:
            e = sm((T - t0) / (t1 - t0))
            for s in (1, 2, 3):
                if s not in (sa, sb):
                    room[s] = 75 * math.sin(math.pi * e)

    def slot_pos(s):
        if s == 0:
            return (0.0, 0.0)
        k = s - 1
        d = (
            226
            + 14 * math.sin(1.3 * tt + k * 2.1)
            + (1 - meet) * 380
            + settle * 360
            + room.get(s, 0)
        )
        a = rot + k * TAU / 3
        return (d * math.cos(a), d * math.sin(a))

    slot_of = [0, 1, 2, 3]
    moving = {}
    for t0, t1, sa, sb in events:
        ca, cb = slot_of.index(sa), slot_of.index(sb)
        if t1 <= T:
            slot_of[ca], slot_of[cb] = sb, sa
        elif t0 <= T:
            e = sm((T - t0) / (t1 - t0))
            moving[ca] = (sa, sb, e, 1)
            moving[cb] = (
                sb,
                sa,
                e,
                1,
            )  # direction already flips, so same sign keeps them on opposite sides
    centre = slot_of.index(0)

    pos = []
    for i in range(4):
        if i not in moving:
            pos.append(slot_pos(slot_of[i]))
            continue
        fr, to, e, side = moving[i]
        A, B = slot_pos(fr), slot_pos(to)
        # the pair turns half a circle around its midpoint, like two dancers, so they never collide
        mx, my = (A[0] + B[0]) / 2, (A[1] + B[1]) / 2
        vx, vy = A[0] - mx, A[1] - my
        th = math.pi * e * side
        pos.append(
            (mx + vx * math.cos(th) - vy * math.sin(th), my + vx * math.sin(th) + vy * math.cos(th))
        )

    ops = [1 if i == centre else meet * (1 - settle) for i in range(4)]
    radii = []
    for i, (R, ph) in enumerate(circles):
        live = R * (1 + 0.035 * math.sin(2.1 * T + ph) * wave)
        if i == centre:
            radii.append(lerp(110 + 6 * br * breath_on if i == 0 else live, 110, hold))
        else:
            radii.append(live)

    rings = []
    for i, (_r, ph) in enumerate(circles):
        if ops[i] < 0.002:
            continue
        cx, cy = pos[i]
        R = radii[i]
        near = []
        for j in range(4):
            if j == i or ops[j] < 0.002:
                continue
            dx, dy = pos[j][0] - cx, pos[j][1] - cy
            gap = math.hypot(dx, dy) - R - radii[j]
            p = min(1, max(0, 1 - gap / 60)) * ops[j]
            if p > 0:
                near.append((math.atan2(dy, dx), p))
        base = lerp(9 + 11 * br, 12, 1 - breath_on) if i == 0 else 12

        def dyn(a, base=base, ph=ph, near=near):
            w = base + wave * (
                7 * math.cos(a - 1.6 * T + ph)
                + 4 * math.cos(2 * a + 2.3 * T + 1.3 * ph)
                + 2.5 * math.cos(3 * a - 1.1 * T + ph)
            )
            op = 0.0
            for d0, p in near:
                d = math.atan2(math.sin(a - d0), math.cos(a - d0))
                op += p * math.exp(-(d * d) / 0.4)
            return w * (1 - 0.9 * min(1, op))

        if i == centre:
            tf = lambda a, dyn=dyn: lerp(dyn(a), 14 + 12 * math.cos(a + 2.36), hold)  # noqa: E731
        else:
            tf = dyn
        rings.append((ring_pts(cx, cy, R, tf), ops[i]))

    word_op = max(sm((T - 14.6) / 1.2), intro)
    ga = (
        math.pi / 4
        + (1 - hold) * 0.9 * math.sin(TAU * T / DUR)
        + (1 - hold) * 0.35 * math.sin(0.9 * T)
    )
    # the colour field spans one ring end to end, and widens to span the group when they meet
    gl = lerp(175, 330, meet * (1 - settle))
    return rings, word_op, z, ga, gl


def font_path():
    if not FONT_PATH.exists():
        FONT_PATH.parent.mkdir(parents=True, exist_ok=True)
        urllib.request.urlretrieve(FONT_URL, FONT_PATH)
    return str(FONT_PATH)


def wordmark_mask(W, H, scale):
    size = round(34 * scale)
    font = ImageFont.truetype(font_path(), size)
    font.set_variation_by_name("ExtraBold")
    w, h = round(W * 0.6), round(size * 2)
    img = Image.new("L", (w, h), 0)
    ImageDraw.Draw(img).text(
        (w / 2, h * 0.7), "Social Energy Lab", font=font, fill=255, anchor="ms"
    )
    stride = cairo.ImageSurface.format_stride_for_width(cairo.FORMAT_A8, w)
    raw = img.tobytes()
    buf = bytearray(stride * h)
    for y in range(h):
        buf[y * stride : y * stride + w] = raw[y * w : (y + 1) * w]
    surf = cairo.ImageSurface.create_for_data(buf, cairo.FORMAT_A8, w, h, stride)
    # the text's baseline sits at scene y = 212, as in the canvas artboard
    return surf, W / 2 - w / 2, H / 2 + 212 * scale - h * 0.7, buf


def draw(ctx, T, W, H, scale, stops, mask):
    rings, word_op, z, ga, L = scene(T)
    ctx.set_source_rgb(1, 1, 1)
    ctx.paint()
    ctx.save()
    ctx.translate(W / 2, H / 2)
    ctx.scale(scale * z, scale * z)
    cx, cy = L * math.cos(ga), L * math.sin(ga)
    grad = cairo.LinearGradient(-cx, -cy, cx, cy)
    for off, col in zip((0, 0.5, 1), stops, strict=True):
        grad.add_color_stop_rgb(off, *hexrgb(col))
    ctx.set_fill_rule(cairo.FILL_RULE_WINDING)
    for (outer, inner), op in rings:
        ctx.new_path()
        for loop in (outer, inner):
            ctx.move_to(*loop[0])
            for p in loop[1:]:
                ctx.line_to(*p)
            ctx.close_path()
        ctx.clip()
        ctx.set_source(grad)
        ctx.paint_with_alpha(op)
        ctx.reset_clip()
    ctx.restore()
    if word_op > 0.002:
        surf, x, y, _ = mask
        ctx.set_source_rgba(*hexrgb(INK), word_op)
        ctx.mask_surface(surf, x, y)


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--out", type=Path, required=True, help="folder for the MP4 and PNG")
    ap.add_argument("--palette", choices=PALETTES, default="aurora")
    ap.add_argument("--size", default="1920x1080", help="WIDTHxHEIGHT, default 1920x1080")
    ap.add_argument("--fps", type=int, default=30)
    args = ap.parse_args()
    W, H = (int(v) for v in args.size.lower().split("x"))
    scale = min(H / 600, W / 660)  # the artboard's scene is 660 x 600
    stops = PALETTES[args.palette]
    args.out.mkdir(parents=True, exist_ok=True)
    surf = cairo.ImageSurface(cairo.FORMAT_ARGB32, W, H)
    ctx = cairo.Context(surf)
    ctx.set_antialias(cairo.ANTIALIAS_BEST)
    mask = wordmark_mask(W, H, scale)
    name = f"social-energy-lab-{args.palette}-{W}x{H}"
    mp4 = args.out / f"{name}.mp4"
    # fmt: off
    ff = subprocess.Popen(
        [
            "ffmpeg", "-y", "-loglevel", "error",
            "-f", "rawvideo", "-pix_fmt", "bgra", "-s", f"{W}x{H}", "-r", str(args.fps), "-i", "-",
            "-c:v", "libx264", "-preset", "slow", "-crf", "16", "-pix_fmt", "yuv420p",
            "-vf", "scale=out_color_matrix=bt709:out_range=tv",
            "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
            "-movflags", "+faststart", str(mp4),
        ],
        stdin=subprocess.PIPE,
    )
    # fmt: on
    for f in range(round(DUR * args.fps)):
        draw(ctx, f / args.fps, W, H, scale, stops, mask)
        surf.flush()
        ff.stdin.write(bytes(surf.get_data()))
    ff.stdin.close()
    if ff.wait() != 0:
        raise SystemExit("ffmpeg failed")
    # the settled logo, for a static slide or the video's poster frame
    draw(ctx, 17.2, W, H, scale, stops, mask)
    surf.write_to_png(str(args.out / f"{name}-logo.png"))
    print(mp4)


if __name__ == "__main__":
    main()
