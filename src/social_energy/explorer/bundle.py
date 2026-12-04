"""The explorer bundle: an ID-free binary copy of already-filtered presence tables.

The bundle is what the browser app reads. It is written only outside the repository. It carries
no device IDs or names, and its tables no study IDs: nodes are shuffled indices ``0..N-1``; only
the team bundle's ``person.json`` names each node's study ID. Filtering (consent, exclusions,
who is a node) is the caller's job and happens before ``write_bundle``; rows the bundle cannot
place (an entity that is not a node, a bin outside the range, an RSSI below the floor) are
dropped and counted.

Staff (course leaders and other adults who are not participants) may be nodes in a team or
synthetic bundle only: ``BundleInput.staff`` names them and ``meta["nodes"]`` marks each with
``"staff": true``. The app hides them, and every row that touches them, unless its staff switch
is on, so with the switch off it shows exactly the participants-only bundle.

Layout: ``meta.json`` plus one ``.bin`` file per table. A ``.bin`` file is its columns
concatenated, little-endian, each ``count`` long; ``meta["files"]`` lists the columns in order.

    pairs.bin    bin u16 · a u16 · b u16 · rssi i8        (a < b; sorted by bin)
    seen.bin     bin u16 · node u16                       (sorted by bin)
    rooms.bin    bin u16 · node u16 · loc u16             (sorted by bin)
    presses.bin  sec u32 · node u16                       (seconds since t0; sorted)
    bins.bin     phase u8 · day u8                        (one row per bin)

With ``PersonData`` (team mode only) the bundle also carries the person view's ``eda.bin``,
``person.json`` and, when there are self-report descriptions, ``moments.json``, described in
``person.py``; ``meta["person"]`` names them.

With ``sound`` the bundle carries ``sound.json``: ``{"rooms": [label, ...], "leq": [[dBFS or
null per bin], ...]}``, one row per room in ``rooms`` order, levels rounded to 0.1 dB.
``meta["sound"]`` names it. Levels are relative to each recorder's full scale: a room is
compared with itself, not with another room. When ``sound`` has the six band columns
``band_0`` … ``band_5`` (dB in the bands of ``SOUND_BANDS``), the file also carries ``"bands":
{"hz": [label, ...], "db": [[[six dB] or null per bin], ...]}``, rooms in the same order.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import numpy as np
import polars as pl

from .. import paths
from ..study import ExplorerConfig
from .person import (
    EDA_COLUMNS,
    EDA_SCHEMA,
    PersonData,
    eda_frame,
    moments_json,
    person_json,
    write_person_json,
)

VERSION = 1
DTYPES = {"u8": np.uint8, "i8": np.int8, "u16": np.uint16, "u32": np.uint32}
COLUMNS = {
    "pairs": [("bin", "u16"), ("a", "u16"), ("b", "u16"), ("rssi", "i8")],
    "seen": [("bin", "u16"), ("node", "u16")],
    "rooms": [("bin", "u16"), ("node", "u16"), ("loc", "u16")],
    "presses": [("sec", "u32"), ("node", "u16")],
    "bins": [("phase", "u8"), ("day", "u8")],
}


@dataclass(frozen=True)
class BundleInput:
    t0: datetime  # UTC, start of bin 0
    n_bins: int
    bin_seconds: int
    nodes: dict[str, str | None]  # entity -> course key (None = unknown)
    locations: dict[str, tuple[str, str]]  # location entity -> (label, zone)
    pairs: pl.DataFrame  # a, b, bin (UTC), max_rssi
    seen: pl.DataFrame  # entity, bin
    rooms: pl.DataFrame  # entity, bin, location
    presses: pl.DataFrame  # entity, t (UTC)
    rssi_floor: int  # weakest RSSI kept in pairs
    staff: frozenset[str] = frozenset()  # nodes who are staff, not participants; team mode only
    persons: PersonData | None = None  # the person view's data; team mode only
    # room (label), bin (UTC, a bin start), leq (dBFS); optionally band_0 … band_5 (dB)
    sound: pl.DataFrame | None = None


def _bin_index(col: str, inp: BundleInput) -> pl.Expr:
    t0 = pl.lit(inp.t0).dt.convert_time_zone("UTC")
    return ((pl.col(col) - t0).dt.total_seconds() // inp.bin_seconds).cast(pl.Int64)


def _in_range(k: pl.Expr, n: int) -> pl.Expr:
    return (k >= 0) & (k < n)


def _local_to_bin(value: str, tz: ZoneInfo, inp: BundleInput) -> int:
    t = datetime.fromisoformat(value).replace(tzinfo=tz).astimezone(UTC)
    k = int((t - inp.t0).total_seconds() // inp.bin_seconds)
    return min(max(k, 0), inp.n_bins)


def _write(
    out_dir: Path, name: str, frame: dict[str, np.ndarray], columns: dict | None = None
) -> dict:
    cols = (columns or COLUMNS)[name]
    count = len(frame[cols[0][0]])
    with (out_dir / f"{name}.bin").open("wb") as f:
        for col, dtype in cols:
            dt = np.dtype(DTYPES[dtype]).newbyteorder("<")
            f.write(np.asarray(frame[col]).astype(dt).tobytes())
    return {"count": count, "columns": [list(c) for c in cols]}


def write_bundle(
    inp: BundleInput,
    out_dir: Path,
    config: ExplorerConfig,
    *,
    timezone: str,
    mode: str = "team",
    qa: dict | None = None,
    seed: int | None = None,
) -> dict:
    """Write the bundle for ``inp`` to ``out_dir`` (outside the repo). Returns its meta."""
    out_dir = paths.refuse_inside_repo(out_dir)
    if inp.persons is not None and mode not in ("team", "synthetic"):
        raise ValueError(f"person data is for the local team bundle only, not mode {mode!r}")
    if inp.staff and mode not in ("team", "synthetic"):
        raise ValueError(f"staff are for the local team bundle only, not mode {mode!r}")
    if not inp.staff <= set(inp.nodes):
        raise ValueError("every staff entity must be a node")
    if inp.n_bins > 65535 or len(inp.nodes) > 65535 or len(inp.locations) > 65535:
        raise ValueError("bundle indices are 16-bit: too many bins, nodes or locations")
    out_dir.mkdir(parents=True, exist_ok=True)
    tz = ZoneInfo(timezone)
    qa = dict(qa or {})

    # Nodes: shuffled from OS entropy (seed=None), so the order cannot be recomputed from this
    # public code and the tables say nothing about study IDs. A seed is for tests only.
    entities = sorted(inp.nodes)
    order = np.random.default_rng(seed).permutation(len(entities))
    node_of = {e: int(order[i]) for i, e in enumerate(entities)}
    courses = list(config.courses)
    for e in entities:
        key = inp.nodes[e]
        if key is not None and key not in courses:
            courses.append(key)
    node_course = [-1] * len(entities)
    node_staff = [False] * len(entities)
    for e, i in node_of.items():
        key = inp.nodes[e]
        node_course[i] = courses.index(key) if key is not None else -1
        node_staff[i] = e in inp.staff

    loc_entities = sorted(inp.locations)
    zones = sorted({zone for _, zone in inp.locations.values()})
    loc_of = {e: i for i, e in enumerate(loc_entities)}

    def node_expr(col: str) -> pl.Expr:
        return pl.col(col).replace_strict(node_of, default=None, return_dtype=pl.Int64)

    # Pairs.
    p = inp.pairs.with_columns(
        _bin_index("bin", inp).alias("k"), node_expr("a").alias("na"), node_expr("b").alias("nb")
    )
    has_node = pl.col("na").is_not_null() & pl.col("nb").is_not_null()
    qa["pairs_no_node"] = p.filter(~has_node).height
    p = p.filter(has_node)
    qa["pairs_out_of_range"] = p.filter(~_in_range(pl.col("k"), inp.n_bins)).height
    p = p.filter(_in_range(pl.col("k"), inp.n_bins))
    qa["pairs_below_floor"] = p.filter(pl.col("max_rssi") < inp.rssi_floor).height
    p = p.filter(pl.col("max_rssi") >= inp.rssi_floor).sort("k")
    na, nb = p["na"].to_numpy(), p["nb"].to_numpy()
    pairs = {
        "bin": p["k"].to_numpy(),
        "a": np.minimum(na, nb),
        "b": np.maximum(na, nb),
        "rssi": np.clip(p["max_rssi"].to_numpy(), -128, 127),
    }

    # Seen and rooms.
    s = (
        inp.seen.with_columns(_bin_index("bin", inp).alias("k"), node_expr("entity").alias("n"))
        .filter(pl.col("n").is_not_null() & _in_range(pl.col("k"), inp.n_bins))
        .select("k", "n")
        .unique()
        .sort("k", "n")
    )
    r = inp.rooms.with_columns(
        _bin_index("bin", inp).alias("k"),
        node_expr("entity").alias("n"),
        pl.col("location").replace_strict(loc_of, default=None, return_dtype=pl.Int64).alias("l"),
    )
    placed = pl.col("n").is_not_null() & pl.col("l").is_not_null()
    qa["rooms_dropped"] = r.filter(~(placed & _in_range(pl.col("k"), inp.n_bins))).height
    r = r.filter(placed & _in_range(pl.col("k"), inp.n_bins)).sort("k", "n")

    # Presses.
    t0 = pl.lit(inp.t0).dt.convert_time_zone("UTC")
    pr = inp.presses.with_columns(
        (pl.col("t") - t0).dt.total_seconds().alias("sec"), node_expr("entity").alias("n")
    )
    qa["presses_without_node"] = pr.filter(pl.col("n").is_null()).height
    pr = pr.filter(pl.col("n").is_not_null())
    if inp.persons is not None:
        consented = list(inp.persons.consent.get("self_report", ()))
        qa["presses_without_consent"] = pr.filter(~pl.col("entity").is_in(consented)).height
        pr = pr.filter(pl.col("entity").is_in(consented))
    span = inp.n_bins * inp.bin_seconds
    in_span = (pl.col("sec") >= 0) & (pl.col("sec") < span)
    qa["presses_out_of_range"] = pr.filter(~in_span).height
    pr = pr.filter(in_span).sort("sec")

    # Per-bin phase and camp day, in local time.
    day_start = datetime.strptime(config.day_start, "%H:%M")
    shift = timedelta(hours=day_start.hour, minutes=day_start.minute)
    phase, day, days = [], [], []
    first_day = None
    for k in range(inp.n_bins):
        local = (inp.t0 + timedelta(seconds=k * inp.bin_seconds)).astimezone(tz)
        phase.append(config.phase_of(local.time()) if config.phases else 0)
        camp_day = (local - shift).date()
        first_day = first_day or camp_day
        index = (camp_day - first_day).days
        day.append(index)
        if not days or days[-1]["index"] != index:
            days.append({"index": index, "label": camp_day.strftime("%a %d %b"), "start_bin": k})

    files = {
        "pairs": _write(out_dir, "pairs", pairs),
        "seen": _write(out_dir, "seen", {"bin": s["k"].to_numpy(), "node": s["n"].to_numpy()}),
        "rooms": _write(
            out_dir,
            "rooms",
            {"bin": r["k"].to_numpy(), "node": r["n"].to_numpy(), "loc": r["l"].to_numpy()},
        ),
        "presses": _write(
            out_dir, "presses", {"sec": pr["sec"].to_numpy(), "node": pr["n"].to_numpy()}
        ),
        "bins": _write(out_dir, "bins", {"phase": np.array(phase), "day": np.array(day)}),
    }

    def ranges(items: list[dict], label: str) -> list[dict]:
        return [
            {
                "start_bin": _local_to_bin(item["start"], tz, inp),
                "end_bin": _local_to_bin(item["end"], tz, inp),
                label: item[label],
            }
            for item in items
        ]

    meta = {
        "version": VERSION,
        "mode": mode,
        "timezone": timezone,
        "t0": inp.t0.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "bin_seconds": inp.bin_seconds,
        "n_bins": inp.n_bins,
        "rssi_floor": inp.rssi_floor,
        "nodes": [
            {"course": c, "staff": True} if st else {"course": c}
            for c, st in zip(node_course, node_staff, strict=True)
        ],
        "courses": [{"key": k, "name": config.courses.get(k, k)} for k in courses],
        "locations": [
            {"label": inp.locations[e][0], "zone": zones.index(inp.locations[e][1])}
            for e in loc_entities
        ],
        "zones": zones,
        "phases": [name for name, _ in config.phases] or ["all"],
        "days": days,
        "notes": ranges(config.notes, "text"),
        "shade": ranges(config.shade, "label"),
        "defaults": config.defaults,
        "min_group": config.min_group,
        "qa": qa,
        "files": files,
    }
    stale = out_dir / "person.json"
    if inp.persons is not None:
        doc, pqa = person_json(
            inp.persons, node_of, loc_of, t0=inp.t0, bin_seconds=inp.bin_seconds,
            n_bins=inp.n_bins,
        )  # fmt: skip
        n_min = inp.n_bins * inp.bin_seconds // 60
        eda = inp.persons.eda if inp.persons.eda is not None else pl.DataFrame(schema=EDA_SCHEMA)
        cols, eqa = eda_frame(eda, node_of, set(inp.persons.consent.get("eda", ())), inp.t0, n_min)
        files["eda"] = _write(out_dir, "eda", cols, {"eda": EDA_COLUMNS})
        write_person_json(out_dir, doc)
        moments, mqa = moments_json(
            inp.persons.descriptions, node_of, set(inp.persons.consent.get("self_report", ())),
            t0=inp.t0, span_s=inp.n_bins * inp.bin_seconds,
            day_of_sec=lambda sec: day[min(sec // inp.bin_seconds, inp.n_bins - 1)],
            day_of_date={first_day + timedelta(days=d["index"]): d["index"] for d in days},
        )  # fmt: skip
        qa |= pqa | eqa | mqa
        meta["person"] = {"file": "person.json"}
        if moments is not None:
            text = json.dumps(moments, separators=(",", ":"), ensure_ascii=False)
            (out_dir / "moments.json").write_text(text, encoding="utf-8")
            meta["person"]["moments"] = "moments.json"
        else:
            (out_dir / "moments.json").unlink(missing_ok=True)
    else:
        # A rewrite without person data must not leave an earlier export's person files behind.
        stale.unlink(missing_ok=True)
        (out_dir / "eda.bin").unlink(missing_ok=True)
        (out_dir / "moments.json").unlink(missing_ok=True)
    if inp.sound is not None and inp.sound.height:
        doc, dropped = _sound_json(inp)
        (out_dir / "sound.json").write_text(json.dumps(doc, separators=(",", ":")), "utf-8")
        meta["sound"] = "sound.json"
        meta["qa"]["sound_dropped"] = dropped
    else:
        (out_dir / "sound.json").unlink(missing_ok=True)
    (out_dir / "meta.json").write_text(json.dumps(meta, indent=1), encoding="utf-8")
    return meta


#: The frequency bands of the band columns, in Hz.
SOUND_BANDS = ("0-300", "300-1000", "1000-2000", "2000-4000", "4000-8000", "8000-24000")


def _sound_json(inp: BundleInput) -> tuple[dict, int]:
    """Each room's level (and band levels) per bin; rows off the bins or the grid are dropped."""
    rooms = sorted(inp.sound["room"].unique().to_list())
    band_cols = [f"band_{k}" for k in range(len(SOUND_BANDS))]
    has_bands = all(c in inp.sound.columns for c in band_cols)
    leq: list[list[float | None]] = [[None] * inp.n_bins for _ in rooms]
    bands: list[list[list[float] | None]] = [[None] * inp.n_bins for _ in rooms]
    dropped = 0
    cols = ["room", "bin", "leq", *(band_cols if has_bands else [])]
    for room, t, v, *db in inp.sound.select(cols).iter_rows():
        sec = (t - inp.t0).total_seconds()
        k, rest = divmod(sec, inp.bin_seconds)
        if rest or not 0 <= k < inp.n_bins or v is None:
            dropped += 1
            continue
        r = rooms.index(room)
        leq[r][int(k)] = round(v, 1)
        if has_bands and all(x is not None for x in db):
            bands[r][int(k)] = [round(x, 1) for x in db]
    doc: dict = {"rooms": rooms, "leq": leq}
    if has_bands:
        doc["bands"] = {"hz": list(SOUND_BANDS), "db": bands}
    return doc, dropped


def read_bundle(bundle_dir: Path) -> tuple[dict, dict[str, dict[str, np.ndarray]]]:
    """Read a bundle back: its meta and, per table, its columns as numpy arrays."""
    bundle_dir = Path(bundle_dir)
    meta = json.loads((bundle_dir / "meta.json").read_text(encoding="utf-8"))
    tables = {}
    for name, spec in meta["files"].items():
        data = (bundle_dir / f"{name}.bin").read_bytes()
        offset, cols = 0, {}
        for col, dtype in spec["columns"]:
            dt = np.dtype(DTYPES[dtype]).newbyteorder("<")
            cols[col] = np.frombuffer(data, dtype=dt, count=spec["count"], offset=offset)
            offset += dt.itemsize * spec["count"]
        tables[name] = cols
    return meta, tables
