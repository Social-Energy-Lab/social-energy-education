// Network: who is close to whom in the window, drawn on a night-sky canvas like the public
// site's hero. Each course has a home on a ring and ties pull people away from it, so a node in
// the middle is spending time with other courses. The movement is the hero's (layout.js, a port
// of camp_breathes.Simulation), so the explorer and the public page tell the same story. The
// home ring is a drawing choice, not a finding. Staff, when the staff switch is on, are hollow
// rings homed in the middle; off, they are not drawn and take no part in the layout, so it is the
// participants-only one.
import { lowerBound, windowRange } from "../model.js";
import { DEFAULT_SPAN, easeView, fitView, homes, pairKey, Sim } from "../layout.js";

const GLOW_S = 40 * 60;
const HIT_PX = 14; // how near a dot the pointer must be to hover or pick it
const RING = 0.85; // layout.js's home ring, in world units

// The stage is night in both themes (the site's --hero-* tokens), so the glow always reads.
const NIGHT = {
  ink: "#ffffff",
  ink2: "#c3c2b7",
  ring: "#3a3844",
  glow: "#fff3b0",
  courses: ["#3987e5", "#d95926", "#199e70", "#c98500", "#d55181", "#9085e9"],
  unknown: "#8a8984",
};

/** A soft halo sprite in `color`, drawn once: the hero's glow. */
function glowSprite(color) {
  const size = 128;
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d");
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, color);
  grad.addColorStop(0.25, color);
  grad.addColorStop(1, "transparent");
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  const c2 = document.createElement("canvas");
  c2.width = c2.height = size;
  const g2 = c2.getContext("2d");
  const grad2 = g2.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad2.addColorStop(0, "rgba(255,255,255,1)");
  grad2.addColorStop(0.35, "rgba(255,255,255,0.35)");
  grad2.addColorStop(1, "rgba(255,255,255,0)");
  g2.fillStyle = grad2;
  g2.fillRect(0, 0, size, size);
  g2.globalCompositeOperation = "source-in";
  g2.drawImage(c, 0, 0);
  return c2;
}

export function create(el, ctx, legendEl) {
  const { nNodes, nodeCourse, meta } = ctx;
  const nCourses = meta.courses.length;
  el.classList.add("night-stage");
  const canvas = document.createElement("canvas");
  el.append(canvas);
  const empty = document.createElement("div");
  empty.className = "empty";
  el.append(empty);
  const g = canvas.getContext("2d");
  const sprite = glowSprite(NIGHT.glow);
  const courseColor = (c) => (c < 0 ? NIGHT.unknown : NIGHT.courses[c % NIGHT.courses.length]);
  const hidden = (i) => ctx.hidden?.(i) ?? false;
  const isStaff = (i) => ctx.isStaff?.[i] === 1;
  let active = null; // null: every node takes part in the layout

  const sim = new Sim(homes(nodeCourse, nCourses, 1), 0);
  let edges = { a: [], b: [], bins: [], maxRssi: [] };
  let weights = new Map();
  let edgeKeys = "";
  let vis = new Uint8Array(nNodes);
  let glow = new Float32Array(nNodes);
  let zoneOf = new Int16Array(nNodes).fill(-1);
  let st = null;
  let pr = null;
  let degree = new Uint16Array(nNodes);
  let cam = null;
  let camMoving = false;
  let raf = 0;
  let last = 0;

  // Legend: course colours and names under the stage, not on it; click to highlight.
  function legend() {
    legendEl.replaceChildren();
    const items = meta.courses.map((c, i) => [i, c.name, ctx.colors.course[i]]);
    if (ctx.hasUnknown) items.push([-1, "course not known", ctx.colors.unknown]);
    if (ctx.showStaff) items.push([-2, "staff", null]);
    for (const [i, name, color] of items) {
      const item = document.createElement("span");
      item.className = "item";
      if (st && st.course !== null && st.course !== i) item.classList.add("dim");
      const swatch = color ? `background:${color}` : `background:transparent;box-shadow:inset 0 0 0 2px ${ctx.colors.ink2}`;
      item.innerHTML = `<span class="swatch" style="${swatch}"></span>${name}`;
      if (i >= 0) item.addEventListener("click", () => ctx.set({ course: st.course === i ? null : i }));
      legendEl.append(item);
    }
    const glowItem = document.createElement("span");
    glowItem.className = "item";
    glowItem.innerHTML = `<span class="swatch" style="background:${ctx.colors.glow};box-shadow:0 0 6px ${ctx.colors.glow}"></span>pressed the button (last 40 min)`;
    legendEl.append(glowItem);
  }

  let pickedSet = new Set();
  let nearPicked = new Uint8Array(nNodes);
  function edgeLit(a, b) {
    if (!st) return true;
    if (pickedSet.size) return pickedSet.has(a) || pickedSet.has(b);
    const ca = nodeCourse[a];
    const cb = nodeCourse[b];
    if (st.course !== null && ca !== st.course && cb !== st.course) return false;
    if (st.cell) {
      const [x, y] = st.cell;
      const ga = ctx.groupOf(a);
      const gb = ctx.groupOf(b);
      if (!((ga === x && gb === y) || (ga === y && gb === x))) return false;
    }
    if (st.zone !== null && (zoneOf[a] !== st.zone || zoneOf[b] !== st.zone)) return false;
    return true;
  }
  function nodeLit(i) {
    if (!st) return true;
    if (pickedSet.size) return pickedSet.has(i) || nearPicked[i] === 1;
    if (st.course !== null && nodeCourse[i] !== st.course) return false;
    if (st.cell && !st.cell.includes(ctx.groupOf(i))) return false;
    if (st.zone !== null && zoneOf[i] !== st.zone) return false;
    return true;
  }

  function size() {
    return { w: canvas.clientWidth, h: canvas.clientHeight };
  }
  /** Screen position of node i under the current camera. */
  function at(i) {
    const { cx, cy, s } = cam;
    return [cx + sim.pos[2 * i] * s, cy - sim.pos[2 * i + 1] * s];
  }
  const dotRadius = (w, h) => Math.max(2.6, Math.min(6, (Math.min(w, h) / DEFAULT_SPAN) * 0.028));

  function draw(ease = false) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const { w, h } = size();
    if (!w || !h) return;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const base = Math.min(w, h) / DEFAULT_SPAN; // dot and line sizes do not follow the zoom
    const r = dotRadius(w, h);
    const target = fitView(sim.pos, w, h, { pad: 2 * r + 4 });
    if (!cam || !ease) {
      cam = target;
      camMoving = false;
    } else {
      cam = easeView(cam, target, 0.08);
      camMoving = cam.moving;
    }
    const { cx, cy, s } = cam;
    const pos = sim.pos;
    const X = (i) => cx + pos[2 * i] * s;
    const Y = (i) => cy - pos[2 * i + 1] * s;

    // The ring the courses live on: a hint, not a label.
    g.globalAlpha = 0.5;
    g.strokeStyle = NIGHT.ring;
    g.lineWidth = 1;
    g.setLineDash([2, 6]);
    g.beginPath();
    g.arc(cx, cy, RING * s, 0, 2 * Math.PI);
    g.stroke();
    g.setLineDash([]);

    // Ties: same course in the course colour, across courses in white; faded when filtered out.
    const maxBins = pr ? pr.windowBins : 24;
    g.lineWidth = Math.max(0.8, base * 0.004);
    for (let k = 0; k < edges.a.length; k++) {
      const i = edges.a[k];
      const j = edges.b[k];
      const ci = nodeCourse[i];
      const same = ci >= 0 && ci === nodeCourse[j];
      const alpha = Math.min(0.85, Math.max(0.15, (edges.bins[k] / maxBins) * 2.2));
      g.strokeStyle = same ? courseColor(ci) : NIGHT.ink;
      g.globalAlpha = edgeLit(i, j) ? alpha * (same ? 0.8 : 0.55) : 0.04;
      g.beginPath();
      g.moveTo(X(i), Y(i));
      g.lineTo(X(j), Y(j));
      g.stroke();
    }

    // Glow of recent presses.
    g.globalCompositeOperation = "lighter";
    for (let i = 0; i < nNodes; i++) {
      if (!glow[i] || (ctx.members && !ctx.members[i]) || hidden(i)) continue;
      const d = r * (5 + 5 * glow[i]);
      g.globalAlpha = (0.25 + 0.65 * glow[i]) * (nodeLit(i) ? 1 : 0.25);
      g.drawImage(sprite, X(i) - d, Y(i) - d, 2 * d, 2 * d);
    }
    g.globalCompositeOperation = "source-over";

    // Dots: unseen ones faded, filtered-out ones dimmer still.
    // Staff: hollow rings.
    for (let i = 0; i < nNodes; i++) {
      if (hidden(i)) continue;
      g.globalAlpha = (vis[i] ? 1 : 0.2) * (nodeLit(i) ? 1 : 0.2);
      g.beginPath();
      g.arc(X(i), Y(i), isStaff(i) ? r * 0.8 : r, 0, 2 * Math.PI);
      if (isStaff(i)) {
        g.strokeStyle = NIGHT.ink;
        g.lineWidth = Math.max(1.2, r * 0.4);
        g.stroke();
      } else {
        g.fillStyle = courseColor(nodeCourse[i]);
        g.fill();
      }
    }
    // A bright core on a dot that just pressed.
    g.fillStyle = NIGHT.glow;
    for (let i = 0; i < nNodes; i++) {
      if (glow[i] < 0.05 || (ctx.members && !ctx.members[i]) || hidden(i)) continue;
      g.globalAlpha = glow[i] * (nodeLit(i) ? 1 : 0.25);
      g.beginPath();
      g.arc(X(i), Y(i), r * 0.55, 0, 2 * Math.PI);
      g.fill();
    }
    g.globalAlpha = 1;

    // Picked people: a ring and their name.
    g.font = "600 11px system-ui, sans-serif";
    g.textAlign = "left";
    g.textBaseline = "middle";
    for (const i of pickedSet) {
      g.strokeStyle = NIGHT.ink;
      g.lineWidth = 2;
      g.beginPath();
      g.arc(X(i), Y(i), r + 4, 0, 2 * Math.PI);
      g.stroke();
      g.fillStyle = NIGHT.ink;
      g.shadowColor = "#000";
      g.shadowBlur = 6;
      g.fillText(ctx.personName(i), X(i) + r + 6, Y(i) - r - 3);
      g.shadowBlur = 0;
    }
  }

  // The animation: while playing the layout keeps moving; paused, it settles and stops, so a
  // dot stays where the eye (and the mouse) left it.
  function frame(ts) {
    raf = 0;
    const dt = last ? Math.min(0.1, (ts - last) / 1000) : 1 / 60;
    last = ts;
    sim.step(weights, vis, Math.max(1, Math.min(8, Math.round(dt * 120))), active);
    draw(true);
    const moving = (st && st.playing) || sim.energy() > 0.0004 || camMoving;
    if (moving) raf = requestAnimationFrame(frame);
    else last = 0;
  }
  function wake() {
    if (!raf) raf = requestAnimationFrame(frame);
  }

  let started = false;
  function update(state, p, e, changed) {
    st = state;
    pr = p;
    const { b } = ctx;
    if (ctx.hasStaff) active = Uint8Array.from({ length: nNodes }, (_, i) => (hidden(i) ? 0 : 1));
    vis = new Uint8Array(nNodes);
    const [slo, shi] = windowRange(b.seen.bin, p.endBin, p.windowBins);
    for (let i = slo; i < shi; i++) vis[b.seen.node[i]] = 1;
    // One programme item's people only (app.js): the others fade like people not heard.
    if (ctx.members) for (let i = 0; i < nNodes; i++) vis[i] &= ctx.members[i];

    const key = e.a.map((a, i) => `${a}-${e.b[i]}-${e.bins[i]}`).join(",");
    if (key !== edgeKeys) {
      edgeKeys = key;
      edges = e;
      weights = new Map();
      for (let k = 0; k < e.a.length; k++) {
        weights.set(pairKey(e.a[k], e.b[k]), Math.min(1, e.bins[k] / p.windowBins));
      }
      degree = new Uint16Array(nNodes);
      for (let i = 0; i < e.a.length; i++) { degree[e.a[i]]++; degree[e.b[i]]++; }
    }
    pickedSet = new Set(state.picked);
    nearPicked = new Uint8Array(nNodes);
    for (let k = 0; k < e.a.length; k++) {
      if (pickedSet.has(e.a[k])) nearPicked[e.b[k]] = 1;
      if (pickedSet.has(e.b[k])) nearPicked[e.a[k]] = 1;
    }

    // Glow: presses in the last 40 minutes.
    const now = state.bin * meta.bin_seconds;
    glow = new Float32Array(nNodes);
    const ps = b.presses;
    for (let i = lowerBound(ps.sec, now - GLOW_S); i < ps.sec.length && ps.sec[i] <= now; i++) {
      glow[ps.node[i]] = Math.max(glow[ps.node[i]], 1 - (now - ps.sec[i]) / GLOW_S);
    }

    // Zone of each node at the playhead (for the zone filter and tooltips).
    zoneOf = new Int16Array(nNodes).fill(-1);
    const bin = Math.floor(state.bin);
    const [rlo, rhi] = windowRange(b.rooms.bin, bin + 1, 1);
    for (let i = rlo; i < rhi; i++) zoneOf[b.rooms.node[i]] = ctx.locZone[b.rooms.loc[i]];

    empty.textContent = vis.some((v) => v)
      ? (e.a.length ? "" : "No ties in this window at these settings")
      : "No tags heard in this window";
    if (["course", "theme", "init", "staff"].some((k) => changed.has(k))) legend();
    if (!started) {
      // Open on a settled camp, as the public page does.
      started = true;
      for (let k = 0; k < 60; k++) sim.step(weights, vis, 4, active);
    }
    draw(Boolean(cam));
    wake();
  }

  new ResizeObserver(() => { cam = null; draw(); wake(); }).observe(canvas);

  function nearest(ev) {
    if (!cam) return null;
    const rect = canvas.getBoundingClientRect();
    const mx = ev.clientX - rect.left;
    const my = ev.clientY - rect.top;
    let best = null;
    let bestD = HIT_PX;
    for (let i = 0; i < nNodes; i++) {
      if (hidden(i)) continue;
      const [x, y] = at(i);
      const d = Math.hypot(x - mx, y - my);
      if (d < bestD) { best = i; bestD = d; }
    }
    return best;
  }

  // Hover: a node within HIT_PX, else an edge within 5 px.
  canvas.addEventListener("mousemove", (ev) => {
    if (!st || !cam) return;
    const i = nearest(ev);
    canvas.style.cursor = i !== null ? "pointer" : "";
    if (i !== null) {
      const [dlo, dhi] = ctx.dayRange(ctx.dayOfBin[Math.floor(st.bin)]);
      let today = 0;
      const ps = ctx.b.presses;
      const lo = lowerBound(ps.sec, dlo * meta.bin_seconds);
      for (let k = lo; k < ps.sec.length && ps.sec[k] < dhi * meta.bin_seconds; k++) {
        if (ps.node[k] === i) today++;
      }
      const zone = zoneOf[i] >= 0 ? meta.zones[zoneOf[i]] : "not placed";
      ctx.tip.show(
        (ctx.openPerson ? `<b>${ctx.personName(i)}</b> · ` : "") +
        `<b>${ctx.groupName(i)}</b><br>` +
        `${vis[i] ? `${degree[i]} close ties in the window` : "<span class='muted'>tag not heard in the window</span>"}<br>` +
        `place now: ${zone}<br>button presses today: ${today}` +
        (ctx.moments ? `<br>wrote about ${ctx.moments.filter((m) => m.node === i).length} moments` : "") +
        `<br><span class='muted'>click to ${st.picked.includes(i) ? "unpick" : "pick"}` +
        (ctx.openPerson && !isStaff(i) ? " · double-click to open this person" : "") + "</span>",
        ev.clientX, ev.clientY,
      );
      return;
    }
    const rect = canvas.getBoundingClientRect();
    const mx = ev.clientX - rect.left;
    const my = ev.clientY - rect.top;
    for (let k = 0; k < edges.a.length; k++) {
      const [ax, ay] = at(edges.a[k]);
      const [bx, by] = at(edges.b[k]);
      const t = Math.max(0, Math.min(1, ((mx - ax) * (bx - ax) + (my - ay) * (by - ay)) /
        ((bx - ax) ** 2 + (by - ay) ** 2 || 1)));
      if (Math.hypot(ax + t * (bx - ax) - mx, ay + t * (by - ay) - my) < 5) {
        ctx.tip.show(
          `<b>${ctx.groupName(edges.a[k])}</b> – <b>${ctx.groupName(edges.b[k])}</b><br>` +
          `${edges.bins[k] * meta.bin_seconds / 60} min at close range in the window<br>` +
          `strongest signal ${edges.maxRssi[k]} dBm`,
          ev.clientX, ev.clientY,
        );
        return;
      }
    }
    ctx.tip.hide();
  });
  canvas.addEventListener("mouseleave", () => ctx.tip.hide());
  // Click a dot: pick or unpick it (several can be picked); double-click: open that person in
  // the person view at the playhead (team bundles with it). The dot under the pointer when the
  // button went down counts, even if it drifts before the button comes up.
  let downOn = null;
  canvas.addEventListener("pointerdown", (ev) => { downOn = nearest(ev); });
  let clickTimer = null;
  canvas.addEventListener("click", (ev) => {
    if (!st) return;
    const best = downOn ?? nearest(ev);
    if (best === null) return;
    clearTimeout(clickTimer);
    clickTimer = setTimeout(() => {
      const has = st.picked.includes(best);
      ctx.set({ picked: has ? st.picked.filter((x) => x !== best) : [...st.picked, best] });
    }, 220);
  });
  canvas.addEventListener("dblclick", (ev) => {
    clearTimeout(clickTimer);
    const best = st && ctx.openPerson ? (downOn ?? nearest(ev)) : null;
    if (best !== null && !isStaff(best)) ctx.openPerson(best, Math.floor(st.bin));
  });

  return { update };
}
