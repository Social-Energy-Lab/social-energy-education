// The people page: one or more people side by side, one column each, every part lined up in rows
// so the same thing sits next to the same thing (survey, interview, their people, the academy
// timeline, special moments over time).
//
// Who is compared is the camp's picked people: picking a dot there adds a column here, and the
// chips at the top remove one. Clicking a press, an EDA moment or any time on a timeline marks that
// minute in every column, adds a row with what each compared person was doing then (close to the
// clicked person or not, where, whether they pressed too, their skin response around it), and
// opens the full moment for the clicked person below.
import * as pm from "../person-model.js";
import { descriptionsOf, sharedItems, tiesOf } from "../model.js";

const CASCADE_S = 5 * 60; // "pressed too": within 5 minutes, the cascade window of the analyses
const AROUND_MIN = 15; // skin response shown this many minutes either side of a moment
const TOP_TIES = 8; // people listed under "their people" before "show all"
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const fmt = (x, d = 2) => (x === null || x === undefined ? "–" : Number(x).toFixed(d));
const signed = (x, d = 2) => (x === null || x === undefined ? "–" : `${x > 0 ? "+" : ""}${Number(x).toFixed(d)}`);

// Rows of the comparison, top to bottom: [key, title, explanation id or null].
const ROWS = [
  ["profile", "Survey: trust in life and lust for life", "explain-profile"],
  ["membrane", "Interview: the membrane (how open they were)", "explain-membrane"],
  ["ties", "Their people across the academy", "explain-ties"],
  ["words", "In their own words: self-report cards", null],
  ["timeline", "Across the academy", "explain-timeline"],
  ["at", "At the clicked moment", "explain-at"],
  ["dist", "Special moments over time, against the camp", "explain-dist"],
];

export function create(root, ctx) {
  const { meta, b, nNodes, nBins, person: P } = ctx;
  const binS = meta.bin_seconds;
  const binsPerMin = 60 / binS;
  const edaIx = pm.edaIndex(b.eda, nNodes);
  const rule = P.moment_rule;
  const dayOfMin = (m) => b.bins.day[Math.min(nBins - 1, Math.floor(m * binsPerMin))];
  const nDays = meta.days.length;
  const people = P.people;
  const wave = P.waves[0];
  const $ = (sel) => root.querySelector(sel);

  const st = {
    compared: [], // the camp's picked people, in order
    moment: null, // {sec, kind: "press" | "eda" | "time", node}
    day: -1, // -1: whole academy
    which: "scr",
    course: "",
    type: "",
    q: "",
    open: new Set(), // expanded scales, in every column
    allTies: false,
  };
  const momentsCache = new Map();
  const moments = (node) => {
    const key = `${node}-${st.which}`;
    if (!momentsCache.has(key)) {
      momentsCache.set(key, pm.edaMoments(b.eda, edaIx.lo[node], edaIx.hi[node], dayOfMin, rule, st.which));
    }
    return momentsCache.get(key);
  };
  const hasEda = (i) => people[i].eda && edaIx.hi[i] > edaIx.lo[i];
  let closeRssi = null;
  let rendered = false;
  let comparedKey = "";

  const name = ctx.personName;
  // Participants only: staff have no page, whatever the staff switch says, and the page reads the
  // participants-only tables (ctx.b when it was made), so staff never appear in it.
  const isStaff = (i) => ctx.isStaff?.[i] === 1;
  const byName = Array.from({ length: nNodes }, (_, i) => i).filter((i) => !isStaff(i))
    .sort((a, b) => name(a).localeCompare(name(b), undefined, { numeric: true }));
  const typeOf = (i) => pm.typeLabel(people[i].type) ?? "no survey type";
  const swatch = (i) => `<span class="swatch" style="background:${ctx.nodeCourse[i] < 0 ? ctx.colors.unknown : ctx.colors.course[ctx.nodeCourse[i] % 6]}"></span>`;
  const when = (sec) => {
    const bin = Math.min(nBins - 1, Math.floor(sec / binS));
    const t = new Date(Date.parse(meta.t0) + sec * 1000);
    const clock = new Intl.DateTimeFormat("en-GB", { timeZone: meta.timezone, hour: "2-digit", minute: "2-digit" }).format(t);
    return `${ctx.dayLabel(bin)} ${clock}`;
  };
  const cells = (row) => root.querySelectorAll(`.cell[data-row="${row}"]`);

  // ---- who is compared ---------------------------------------------------------------------------
  const setCompared = (list) => ctx.set({ picked: [...new Set(list)] });
  const add = (i) => setCompared([...st.compared, i]);
  const remove = (i) => setCompared(st.compared.filter((x) => x !== i));

  function chips() {
    const el = $("#people-chips");
    el.innerHTML = st.compared.length
      ? st.compared.map((i) => `<span class="chip">${swatch(i)}<b>${name(i)}</b><button type="button" data-remove="${i}" aria-label="Remove ${name(i)}">×</button></span>`).join("")
      : "<span class='muted'>Nobody picked yet.</span>";
    for (const btn of el.querySelectorAll("[data-remove]")) btn.addEventListener("click", () => remove(Number(btn.dataset.remove)));
  }

  function picker() {
    const el = $("#person-picker");
    const courseOpts = meta.courses.map((c, i) => `<option value="${i}">${esc(c.name)}</option>`).join("");
    const typeOpts = [["high-high", "high trust · high lust"], ["high-low", "high trust · low lust"],
      ["low-high", "low trust · high lust"], ["low-low", "low trust · low lust"], ["none", "no survey type"]]
      .map(([k, l]) => `<option value="${k}">${l}</option>`).join("");
    el.innerHTML = `
      <div class="picker-filters">
        <label>study ID <input type="search" data-q placeholder="find" size="10"></label>
        <label>course <select data-f="course"><option value="">all</option>${courseOpts}</select></label>
        <label>membrane type <select data-f="type"><option value="">all</option>${typeOpts}</select></label>
      </div>
      <div class="picker-list" role="listbox" aria-label="People" aria-multiselectable="true"></div>`;
    for (const sel of el.querySelectorAll("select")) {
      sel.value = st[sel.dataset.f];
      sel.addEventListener("change", () => { st[sel.dataset.f] = sel.value; pickerList(); });
    }
    const q = el.querySelector("[data-q]");
    q.value = st.q;
    q.addEventListener("input", () => { st.q = q.value.trim().toLowerCase(); pickerList(); });
    pickerList();
  }

  function pickerList() {
    const list = $(".picker-list");
    const rows = [];
    for (const i of byName) {
      if (st.course !== "" && ctx.nodeCourse[i] !== Number(st.course)) continue;
      if (st.type !== "" && pm.typeKey(people[i].type) !== st.type) continue;
      if (st.q && !name(i).toLowerCase().includes(st.q)) continue;
      const p = people[i];
      const on = st.compared.includes(i);
      const mods = [p.survey ? "survey" : null, p.membrane ? "interview" : null, hasEda(i) ? "skin response" : null]
        .filter(Boolean).join(" · ");
      rows.push(`<button type="button" class="pick${on ? " on" : ""}" data-node="${i}" role="option" aria-selected="${on}">
        ${swatch(i)}<b>${on ? "✓ " : ""}${name(i)}</b><span>${esc(ctx.courseName(ctx.nodeCourse[i]))}</span>
        <span>${typeOf(i)}</span><span>${pm.pressesOf(b, i).length} presses</span><span class="muted">${mods || "beacons only"}</span>
      </button>`);
    }
    list.innerHTML = rows.join("") || "<p class='muted'>Nobody matches these filters.</p>";
    for (const btn of list.querySelectorAll(".pick")) {
      btn.addEventListener("click", () => {
        const i = Number(btn.dataset.node);
        if (st.compared.includes(i)) remove(i); else add(i);
      });
    }
  }

  // Day and skin-response rule apply to every column's timeline.
  function controls() {
    const el = $("#people-controls");
    el.innerHTML = `<label>timelines show <select data-c="day"><option value="-1">the whole academy</option>${meta.days.map((d) => `<option value="${d.index}">${esc(d.label)}</option>`).join("")}</select></label>
      <label title="Which skin-response rule the rate and the EDA moments use (SCR: skin conductance responses)">skin responses <select data-c="which"><option value="scr">all detected</option><option value="scr_strict">only clear ones (≥ 0.2 µS)</option></select></label>`;
    el.querySelector("[data-c=day]").value = String(st.day);
    el.querySelector("[data-c=which]").value = st.which;
    el.querySelector("[data-c=day]").addEventListener("change", (e) => { st.day = Number(e.target.value); timelines(); });
    el.querySelector("[data-c=which]").addEventListener("change", (e) => { st.which = e.target.value; render(); });
  }

  // ---- the grid ----------------------------------------------------------------------------------
  function grid() {
    const el = $("#people-grid");
    const n = st.compared.length;
    $("#people-empty").hidden = n > 0;
    $("#people-add").open = n === 0 || $("#people-add").open;
    if (!n) { el.innerHTML = ""; return; }
    el.style.gridTemplateColumns = `repeat(${n}, minmax(360px, 1fr))`;
    const parts = st.compared.map((i) => `<div class="cell head-cell" data-row="head" data-node="${i}"></div>`);
    for (const [key, title, explain] of ROWS) {
      if (key === "words" && !ctx.moments) continue;
      parts.push(`<div class="row-head${key === "at" ? " at-head" : ""}" data-for="${key}">
        <h2>${title}</h2>${explain ? `<button type="button" class="q" data-explain="${explain}" aria-expanded="false" aria-label="What am I looking at?">?</button>` : ""}
        <div class="explain-box" hidden></div></div>`);
      for (const i of st.compared) parts.push(`<div class="cell" data-row="${key}" data-node="${i}"></div>`);
    }
    el.innerHTML = parts.join("");
  }

  function each(row, fn) {
    for (const cell of cells(row)) fn(Number(cell.dataset.node), cell);
  }

  // ---- head --------------------------------------------------------------------------------------
  function heads() {
    each("head", (i, el) => {
      const p = people[i];
      const bits = [ctx.courseName(ctx.nodeCourse[i]), p.age !== null ? `${p.age} years` : null,
        p.gender ? `gender ${p.gender}` : null, typeOf(i)].filter(Boolean);
      const k = st.compared.indexOf(i);
      el.innerHTML = `
        <div class="person-head">${swatch(i)}<h2 class="person-name">${name(i)}</h2>
          <span class="head-tools">
            <button type="button" data-move="-1" aria-label="Move left"${k === 0 ? " disabled" : ""}>‹</button>
            <button type="button" data-move="1" aria-label="Move right"${k === st.compared.length - 1 ? " disabled" : ""}>›</button>
            <button type="button" data-x aria-label="Remove from the comparison">×</button>
          </span></div>
        <div class="person-bits">${bits.map(esc).join(" · ")}</div>`;
      el.querySelector("[data-x]").addEventListener("click", () => remove(i));
      for (const btn of el.querySelectorAll("[data-move]")) {
        btn.addEventListener("click", () => {
          const list = [...st.compared];
          const j = k + Number(btn.dataset.move);
          [list[k], list[j]] = [list[j], list[k]];
          setCompared(list);
        });
      }
    });
  }

  // ---- survey ------------------------------------------------------------------------------------
  function quadrant(el, node) {
    const pts = [];
    people.forEach((p, i) => {
      const w = p.survey?.[wave];
      if (w?.trust && w?.lust && w.trust[1] !== null && w.lust[1] !== null) pts.push({ i, x: w.trust[1], y: w.lust[1] });
    });
    const c = ctx.colors;
    const size = 200;
    const svg = d3.select(el).append("svg").attr("width", size).attr("height", size).attr("class", "quadrant");
    const ext = Math.max(2.5, d3.max(pts, (d) => Math.max(Math.abs(d.x), Math.abs(d.y))) || 0);
    const x = d3.scaleLinear().domain([-ext, ext]).range([24, size - 8]);
    const y = d3.scaleLinear().domain([-ext, ext]).range([size - 24, 8]);
    const mx = d3.median(pts, (d) => d.x) ?? 0;
    const my = d3.median(pts, (d) => d.y) ?? 0;
    svg.append("line").attr("x1", x(mx)).attr("x2", x(mx)).attr("y1", 8).attr("y2", size - 24).attr("stroke", c.rule);
    svg.append("line").attr("y1", y(my)).attr("y2", y(my)).attr("x1", 24).attr("x2", size - 8).attr("stroke", c.rule);
    svg.append("text").attr("x", size - 8).attr("y", size - 10).attr("text-anchor", "end").text("trust in life →");
    svg.append("text").attr("transform", `translate(12,${8}) rotate(90)`).text("lust for life →");
    // This person large; the others compared as rings, so the columns can be read against each other.
    const role = (i) => (i === node ? 2 : st.compared.includes(i) ? 1 : 0);
    svg.append("g").selectAll("circle").data(pts.sort((a, b2) => role(a.i) - role(b2.i))).join("circle")
      .attr("cx", (d) => x(d.x)).attr("cy", (d) => y(d.y))
      .attr("r", (d) => [3, 5, 6][role(d.i)])
      .attr("fill", (d) => (role(d.i) === 2 ? c.accent : role(d.i) === 1 ? "none" : c.ink3))
      .attr("stroke", (d) => (role(d.i) === 1 ? c.ink1 : "none")).attr("stroke-width", 1.5)
      .attr("opacity", (d) => (role(d.i) ? 1 : 0.45)).style("cursor", "pointer")
      .on("click", (_, d) => (st.compared.includes(d.i) ? null : add(d.i)))
      .on("mousemove", (ev, d) => ctx.tip.show(`<b>${name(d.i)}</b><br>trust ${signed(d.x)} · lust ${signed(d.y)} (vs camp, in SD)<br><span class="muted">${st.compared.includes(d.i) ? "compared" : "click to add to the comparison"}</span>`, ev.clientX, ev.clientY))
      .on("mouseleave", () => ctx.tip.hide());
    if (!pts.some((d) => d.i === node)) {
      svg.append("text").attr("x", size / 2).attr("y", size / 2).attr("text-anchor", "middle").text("no survey composites");
    }
  }

  function scaleRows(node, block) {
    const sv = people[node].survey;
    const waves = P.waves.filter((w) => sv?.[w]);
    return P.scales.filter((s) => s.block === block).map((s) => {
      const vals = waves.map((w) => sv[w].scales?.[s.key]).map((v) => v ?? [null, null]);
      if (vals.every((v) => v[0] === null) && !waves.some((w) => sv[w].items?.[s.key])) return "";
      const dots = vals.map((v, k) => (v[1] === null ? "" :
        `<span class="zdot w${k}" style="left:${Math.max(0, Math.min(100, (v[1] + 3) / 6 * 100))}%" title="${esc(waves[k])}: ${signed(v[1])} SD from the camp average"></span>`)).join("");
      const open = st.open.has(s.key);
      return `<div class="scale${s.core ? " core" : ""}${s.kind === "gradient" ? " gradient" : ""}">
        <button type="button" class="scale-row" data-key="${esc(s.key)}" aria-expanded="${open}">
          <span class="scale-label">${esc(s.label)}${s.core ? " ●" : ""}${s.kind === "gradient" ? " (gradient)" : ""}</span>
          <span class="zaxis">${dots}</span>
          <span class="scale-val" title="scale mean (SD from the camp average)">${vals.map((v) => `${fmt(v[0])} <span class="muted">(${signed(v[1], 1)})</span>`).join(" / ")}</span>
        </button>${open ? itemTable(node, s, waves) : ""}</div>`;
    }).join("");
  }

  function itemTable(node, s, waves) {
    const sv = people[node].survey;
    const means = P.item_means?.[wave]?.[s.key] ?? [];
    const head = `<tr><th>item</th>${waves.map((w) => `<th>${esc(w)}</th>`).join("")}<th>camp mean</th></tr>`;
    const body = s.items.map((code, k) => `<tr><td>${esc(code)}</td>${waves.map((w) =>
      `<td>${fmt(sv[w].items?.[s.key]?.[k], 0)}</td>`).join("")}<td>${fmt(means[k], 2)}</td></tr>`).join("");
    return `<table class="items"><caption>answers ${s.range[0]}–${s.range[1]}, reverse-worded items turned</caption>${head}${body}</table>`;
  }

  function profiles() {
    each("profile", (i, el) => {
      el.innerHTML = "";
      const p = people[i];
      if (!p.survey) {
        el.innerHTML = "<p class='muted'>No survey (no consent, or no linked submission).</p>";
        return;
      }
      const top = document.createElement("div");
      top.className = "profile-top";
      el.append(top);
      const q = document.createElement("div");
      top.append(q);
      quadrant(q, i);
      const w = p.survey[wave];
      const comp = document.createElement("div");
      comp.className = "composites";
      comp.innerHTML = `
        <div class="big"><span>trust in life</span><b>${signed(w?.trust?.[1])}</b><span class="muted">vs the camp average, in SD</span></div>
        <div class="big"><span>lust for life</span><b>${signed(w?.lust?.[1])}</b><span class="muted">vs the camp average, in SD</span></div>`;
      top.append(comp);
      const scales = document.createElement("div");
      scales.className = "scales";
      scales.innerHTML = `
        <div class="zhead"><span></span><span class="zaxis-labels"><span>below</span><span>camp</span><span>above</span></span><span>score (vs camp)</span></div>
        <h3>Trust in life</h3>${scaleRows(i, "trust")}
        <h3>Lust for life</h3>${scaleRows(i, "lust")}`;
      el.append(scales);
      // Opening a scale opens it in every column, so the items line up for comparison.
      for (const btn of scales.querySelectorAll(".scale-row")) {
        btn.addEventListener("click", () => {
          const k = btn.dataset.key;
          if (st.open.has(k)) st.open.delete(k); else st.open.add(k);
          profiles();
        });
      }
    });
  }

  // ---- interview ---------------------------------------------------------------------------------
  function membranes() {
    each("membrane", (i, el) => {
      const p = people[i];
      const m = p.membrane;
      if (!m) {
        el.innerHTML = "<p class='muted'>No interview codes (no consent, or no coded interview).</p>";
        return;
      }
      const state = (k, label) => {
        const s = m[k];
        if (!s) return "";
        const flags = [s.confidence ? `${s.confidence} confidence` : null, s.led ? "led" : null,
          s.varies ? "varies" : null, s.reviewed === true ? "reviewed" : s.reviewed === "unsure" ? "review unsure" : null]
          .filter(Boolean).join(", ");
        return `<tr><th>${label}</th><td><b>${s.value ?? "na"}</b></td><td class="muted">${flags}</td></tr>`;
      };
      const eps = (m.episodes ?? []).map((e) => `<li>${esc(e.direction ?? "?")} · ${esc(e.category)}${e.day ? ` · ${esc(e.day)}` : " · not placed"}</li>`).join("");
      el.innerHTML = `
        <table class="codes">
          <tr class="primary" title="D_academy_lenient, the primary measure; strict ${signed(m.D_academy, 0)}, signed amount ${signed(m.change_signed, 0)}"><th>change over the academy</th><td><b>${signed(m.D_academy_lenient, 0)}</b></td><td class="muted">opened (+) or closed (−)</td></tr>
          ${state("M_everyday", "in everyday life")}
          ${state("M_arrival", "on arrival")}
          ${state("M_now_lenient", "at the interview")}
          <tr title="D_vs_everyday"><th>academy vs everyday life</th><td><b>${signed(m.D_vs_everyday, 0)}</b></td><td></td></tr>
          <tr><th>in their own words</th><td><b>${esc(m.direction?.value ?? "na")}</b></td><td class="muted">${esc(m.direction?.confidence ?? "")}</td></tr>
          <tr><th>selective</th><td>${m.selective ? "yes" : "no"}</td><td class="muted">${m.primed ? "primed by the lecture" : m.known_elsewhere ? "metaphor known elsewhere" : ""}</td></tr>
          <tr><th>what opened them</th><td colspan="2">${(m.openers ?? []).map(esc).join(", ") || "–"}</td></tr>
          <tr><th>what closed them</th><td colspan="2">${(m.closers ?? []).map(esc).join(", ") || "–"}</td></tr>
        </table>
        ${eps ? `<p class="muted">Episodes</p><ul class="episodes">${eps}</ul>` : ""}
        <p class="muted small">Interview ${p.interview_sec !== null ? when(p.interview_sec) : "time not known"}. 1 closed – 5 open, within this person's own range. Codes only.</p>`;
    });
  }

  // ---- their people ------------------------------------------------------------------------------
  function theirPeople() {
    const rssi = closeRssi ?? meta.defaults.close_rssi;
    const dayLabels = meta.days.map((d) => d.label);
    const hours = (bins) => (bins * binS) / 3600;
    each("ties", (i, el) => {
      const ties = tiesOf(b, i, rssi, b.bins.day, nDays);
      if (!ties.length) {
        el.innerHTML = "<p class='muted'>Nobody close at this setting.</p>";
        return;
      }
      const shown = st.allTies ? ties : ties.slice(0, TOP_TIES);
      const maxDay = Math.max(1, ...ties.flatMap((t) => [...t.perDay]));
      const maxBins = ties[0].bins;
      const rows = shown.map((t) => {
        const o = t.node;
        const items = sharedItems(ctx.itemsFull, i, o).map((k) => ctx.events[k]);
        const kinds = [...new Set(items.map((e) => e.label))];
        const days = [...t.perDay].map((v, d) => `<span class="dbar" style="height:${Math.round((18 * v) / maxDay)}px" title="${esc(dayLabels[d] ?? "")}: ${hours(v).toFixed(1)} h"></span>`).join("");
        const same = ctx.nodeCourse[o] === ctx.nodeCourse[i] && ctx.nodeCourse[i] >= 0;
        const inCompare = st.compared.includes(o);
        return `<tr>
          <td title="${esc(ctx.courseName(ctx.nodeCourse[o]))}${same ? " (same course)" : ""}">${swatch(o)}<b>${name(o)}</b>${same ? " <span class='muted'>same course</span>" : ""}</td>
          <td class="num"><span class="hbar" style="width:${Math.round((48 * t.bins) / maxBins)}px"></span> ${hours(t.bins).toFixed(1)} h</td>
          <td><span class="dbars">${days}</span></td>
          <td class="num" title="${esc(kinds.join(" · "))}">${items.length || "–"}</td>
          <td class="add-cell">${inCompare ? `<span class="muted" title="${esc(name(o))} is compared">✓</span>` : `<button type="button" class="add-one" data-add="${o}" title="Add ${esc(name(o))} as a column" aria-label="Add ${esc(name(o))} as a column">+</button>`}</td></tr>`;
      }).join("");
      el.innerHTML = `
        <p class="muted small">${ties.length} people were close at some point. Hours together over the academy; bars per camp day.</p>
        <div class="scroll"><table class="ties"><tr><th>person</th><th>together</th><th>per day</th><th title="Room items of the programme (electives, rehearsals, sport…) both were at">shared items</th><th></th></tr>${rows}</table></div>
        <p>${ties.length > TOP_TIES ? `<button type="button" data-all>${st.allTies ? `Show the top ${TOP_TIES}` : `Show all ${ties.length}`}</button>` : ""}
        <button type="button" data-top>Compare ${esc(name(i))} with their ${Math.min(5, ties.length)} closest</button></p>`;
      for (const btn of el.querySelectorAll("[data-add]")) btn.addEventListener("click", () => add(Number(btn.dataset.add)));
      el.querySelector("[data-all]")?.addEventListener("click", () => { st.allTies = !st.allTies; theirPeople(); });
      el.querySelector("[data-top]").addEventListener("click", () => setCompared([i, ...ties.slice(0, 5).map((t) => t.node)]));
    });
  }

  // ---- in their own words ------------------------------------------------------------------------
  function words() {
    if (!ctx.moments) return;
    each("words", (i, el) => {
      const mine = descriptionsOf(ctx.moments, { node: i });
      if (!mine.length) {
        el.innerHTML = `<p class="muted">${people[i].self_report ? "No card transcribed with their study ID." : "No self-report consent."}</p>`;
        return;
      }
      el.innerHTML = `<ul class="press-list">${mine.map((m) => `<li class="has-text" data-k="${ctx.moments.indexOf(m)}">
        <span class="t">${m.sec !== null ? `${ctx.dayLabel(m.sec / binS).slice(0, 6)} ${ctx.clockLabel(m.sec / binS)}` : m.day !== null ? ctx.dayLabel(ctx.dayRange(m.day)[0]).slice(0, 6) : "no date"}</span>
        <span class="muted">${esc(m.when ?? "")}</span>
        <span class="desc">${esc(m.text)}</span></li>`).join("")}</ul>`;
      for (const li of el.querySelectorAll("li[data-k]")) {
        li.addEventListener("click", () => ctx.showMoment(ctx.moments[Number(li.dataset.k)]));
      }
    });
  }

  // ---- timelines ---------------------------------------------------------------------------------
  const range = () => (st.day < 0 ? [0, nBins] : ctx.dayRange(st.day));

  function timelines() {
    each("timeline", (i, el) => timeline(i, el));
  }

  function timeline(i, el) {
    el.innerHTML = "";
    const c = ctx.colors;
    const [from, to] = range();
    const width = el.clientWidth || 400;
    const rows = [["programme", 34], ["place", 16], ["people close", 40], ["moments", 26], ["skin resp. / min", 64], ["heart rate", 54]];
    const left = 92;
    const rowGap = 8;
    const height = rows.reduce((s, r) => s + r[1] + rowGap, 0) + 24;
    const svg = d3.select(el).append("svg").attr("width", "100%").attr("height", height);
    const x = d3.scaleLinear().domain([from, to]).range([left, width - 8]);
    const tops = [];
    let yy = 4;
    for (const [label, h] of rows) {
      tops.push(yy);
      svg.append("text").attr("x", 4).attr("y", yy + Math.min(h, 24) / 2 + 4).text(label);
      yy += h + rowGap;
    }
    const axisY = yy;
    for (const s of meta.shade) {
      if (s.end_bin <= from || s.start_bin >= to) continue;
      svg.append("rect").attr("x", x(Math.max(from, s.start_bin))).attr("width", x(Math.min(to, s.end_bin)) - x(Math.max(from, s.start_bin)))
        .attr("y", 0).attr("height", axisY).attr("fill", c.shade);
    }
    // Click anywhere: that time, for everyone compared.
    svg.append("rect").attr("x", left).attr("y", 0).attr("width", Math.max(0, width - left - 8)).attr("height", axisY)
      .attr("fill", "transparent").style("cursor", "crosshair")
      .on("click", (ev) => {
        const k = Math.max(from, Math.min(to - 1, Math.floor(x.invert(d3.pointer(ev)[0]))));
        select({ sec: k * binS, kind: "time", node: i });
      });

    const rooms = pm.roomSeries(b, i, nBins);
    const seen = pm.seenSeries(b, i, nBins);
    // Programme items that apply to the person.
    const lanes = [];
    const g1 = svg.append("g");
    for (const [k, a, z] of pm.eventRuns(P.events, rooms, from, to)) {
      let lane = lanes.findIndex((end) => end <= a);
      if (lane < 0) { lane = lanes.length; lanes.push(0); }
      lanes[lane] = z;
      if (lane > 2) continue;
      const e = P.events[k];
      g1.append("rect").attr("x", x(a)).attr("width", Math.max(1, x(z) - x(a))).attr("y", tops[0] + lane * 11).attr("height", 10)
        .attr("rx", 2).attr("fill", e.all_camp ? c.zoneHi : c.zoneLo).attr("stroke", e.end_known ? "none" : c.ink3).attr("stroke-dasharray", "2 2")
        .on("mousemove", (ev) => ctx.tip.show(`<b>${esc(e.label)}</b><br>${esc(e.kind)}${e.all_camp ? " · all camp" : " · in their room"}<br>${ctx.clockLabel(e.start_bin)}–${ctx.clockLabel(e.end_bin)}${e.end_known ? "" : " (end estimated)"}`, ev.clientX, ev.clientY))
        .on("mouseleave", () => ctx.tip.hide());
    }
    // Place: zone of the room per bin; heard but not placed in grey; not heard blank.
    const g2 = svg.append("g");
    const zoneKey = (k) => (rooms[k] >= 0 ? ctx.locZone[rooms[k]] : seen[k] ? -1 : -2);
    for (const [a, z, key] of pm.runs(from, to, zoneKey)) {
      if (key === -2) continue;
      g2.append("rect").attr("x", x(a)).attr("width", Math.max(0.6, x(z) - x(a))).attr("y", tops[1]).attr("height", 14)
        .attr("fill", key < 0 ? c.rule : c.course[key % 6]).attr("opacity", key < 0 ? 1 : 0.75)
        .on("mousemove", (ev) => ctx.tip.show(`${key < 0 ? "tag heard, not placed in a room" : `zone: ${esc(meta.zones[key])}`}<br>${ctx.clockLabel(a)}–${ctx.clockLabel(z)}`, ev.clientX, ev.clientY))
        .on("mouseleave", () => ctx.tip.hide());
    }
    // People close.
    const close = pm.closeSeries(b, i, closeRssi, nBins);
    let maxClose = 1;
    for (let k = from; k < to; k++) maxClose = Math.max(maxClose, close[k]);
    const yc = d3.scaleLinear().domain([0, maxClose]).range([tops[2] + 40, tops[2]]);
    svg.append("path").attr("fill", c.accent).attr("opacity", 0.35).style("pointer-events", "none")
      .attr("d", d3.area().x((k) => x(k)).y0(yc(0)).y1((k) => yc(close[k])).curve(d3.curveStepAfter)(d3.range(from, to)));
    svg.append("g").attr("class", "axis").attr("transform", `translate(${left},0)`).call(d3.axisLeft(yc).ticks(2).tickSize(3));
    // Moments: presses (their own), EDA moments (from the skin response, exploratory), the interview.
    const g4 = svg.append("g");
    const inView = (sec) => sec >= from * binS && sec < to * binS;
    for (const s of pm.pressesOf(b, i).filter(inView)) {
      g4.append("rect").attr("x", x(s / binS) - 1.5).attr("width", 3).attr("y", tops[3]).attr("height", 12).attr("fill", c.accent)
        .style("cursor", "pointer").on("click", () => select({ sec: s, kind: "press", node: i }))
        .on("mousemove", (ev) => ctx.tip.show(`pressed the button at ${when(s)}<br><span class="muted">click to compare everyone at this minute</span>`, ev.clientX, ev.clientY))
        .on("mouseleave", () => ctx.tip.hide());
    }
    if (hasEda(i)) {
      for (const m of moments(i).filter((m) => inView(m.min * 60))) {
        g4.append("circle").attr("cx", x(m.min * binsPerMin)).attr("cy", tops[3] + 19).attr("r", 3.5).attr("fill", c.glow).attr("stroke", c.ink3).attr("stroke-width", 0.5)
          .style("cursor", "pointer").on("click", () => select({ sec: m.min * 60, kind: "eda", node: i }))
          .on("mousemove", (ev) => ctx.tip.show(`a burst of skin responses at ${when(m.min * 60)} (EDA moment, exploratory)<br>${fmt(m.rate, 1)} per minute, ${fmt(m.z, 1)} SD above their day${m.uncertain ? "<br>clock uncertain" : ""}<br><span class="muted">click to compare everyone at this minute</span>`, ev.clientX, ev.clientY))
          .on("mouseleave", () => ctx.tip.hide());
      }
    }
    const iv = people[i].interview_sec;
    if (iv !== null && inView(iv)) {
      g4.append("path").attr("d", d3.symbol(d3.symbolDiamond, 60)()).attr("transform", `translate(${x(iv / binS)},${tops[3] + 6})`).attr("fill", c.ink1)
        .on("mousemove", (ev) => ctx.tip.show(`interview at ${when(iv)}`, ev.clientX, ev.clientY)).on("mouseleave", () => ctx.tip.hide());
    }
    edaRows(svg, i, from, to, x, tops[4], 64, tops[5], 54, left);
    svg.append("g").attr("class", "axis").attr("transform", `translate(0,${axisY})`).call(
      st.day < 0
        ? d3.axisBottom(x).tickValues(meta.days.map((d) => d.start_bin)).tickFormat((k) => ctx.dayLabel(k).slice(4, 6)).tickSize(3)
        : d3.axisBottom(x).ticks(Math.max(3, Math.floor(width / 70))).tickFormat((k) => ctx.clockLabel(k)).tickSize(3),
    );
    // The clicked minute, in every column.
    if (st.moment && inView(st.moment.sec)) {
      const mx = x(st.moment.sec / binS);
      svg.append("line").attr("class", "cursor moment-line").attr("x1", mx).attr("x2", mx).attr("y1", 0).attr("y2", axisY);
    }
  }

  function edaRows(svg, i, from, to, x, top1, h1, top2, h2, left) {
    const c = ctx.colors;
    const lo = edaIx.lo[i];
    const hi = edaIx.hi[i];
    if (!people[i].eda || hi <= lo) {
      svg.append("text").attr("x", left + 4).attr("y", top1 + 20).attr("class", "muted")
        .text(people[i].eda ? "skin-response sensor not worn" : "no consent for the skin-response sensor");
      return;
    }
    const e = b.eda;
    const fromMin = (from * binS) / 60;
    const toMin = (to * binS) / 60;
    const step = st.day < 0 ? binS / 60 : 1;
    const n = Math.ceil((toMin - fromMin) / step);
    const scr = new Float64Array(n).fill(NaN);
    const hr = new Float64Array(n).fill(NaN);
    const worn = new Uint8Array(n);
    const unsure = new Uint8Array(n);
    const ns = new Uint16Array(n);
    const nh = new Uint16Array(n);
    for (let r = lo; r < hi; r++) {
      const m = e.min[r];
      if (m < fromMin || m >= toMin) continue;
      const k = Math.floor((m - fromMin) / step);
      worn[k] = 1;
      if (e.flags[r] & pm.CLOCK_UNCERTAIN) unsure[k] = 1;
      const v = pm.rate(e, r, st.which);
      if (v !== null) { scr[k] = (ns[k] ? scr[k] : 0) + v; ns[k]++; }
      if (e.flags[r] & pm.HR_OK && e.hr[r]) { hr[k] = (nh[k] ? hr[k] : 0) + e.hr[r]; nh[k]++; }
    }
    for (let k = 0; k < n; k++) { if (ns[k]) scr[k] /= ns[k]; if (nh[k]) hr[k] /= nh[k]; }
    const xs = (k) => x((fromMin + k * step) / (binS / 60));
    const w = Math.max(0.6, xs(1) - xs(0));
    for (const [a, z, key] of pm.runs(0, n, (k) => (!worn[k] ? 1 : unsure[k] ? 2 : 0))) {
      if (!key) continue;
      for (const [t, h] of [[top1, h1], [top2, h2]]) {
        svg.append("rect").attr("x", xs(a)).attr("width", Math.max(0.6, xs(z) - xs(a))).attr("y", t).attr("height", h)
          .attr("fill", key === 1 ? c.rule : c.glow).attr("opacity", key === 1 ? 0.45 : 0.18).style("pointer-events", "none");
      }
    }
    const ext = (arr) => { let a = Infinity, z = -Infinity; for (const v of arr) if (!Number.isNaN(v)) { a = Math.min(a, v); z = Math.max(z, v); } return a === Infinity ? [0, 1] : [a, z]; };
    const y1 = d3.scaleLinear().domain([0, Math.max(1, ext(scr)[1])]).nice().range([top1 + h1, top1 + 2]);
    const [ha, hz] = ext(hr);
    const y2 = d3.scaleLinear().domain([Math.min(ha, 60), Math.max(hz, 100)]).nice().range([top2 + h2, top2 + 2]);
    svg.append("g").attr("class", "axis").attr("transform", `translate(${left},0)`).call(d3.axisLeft(y1).ticks(2).tickSize(3));
    svg.append("g").attr("class", "axis").attr("transform", `translate(${left},0)`).call(d3.axisLeft(y2).ticks(2).tickSize(3));
    const line = (arr, y) => d3.line().defined((k) => !Number.isNaN(arr[k])).x((k) => xs(k) + w / 2).y((k) => y(arr[k]))(d3.range(n));
    svg.append("path").attr("fill", "none").attr("stroke", c.accent).attr("stroke-width", 1).style("pointer-events", "none").attr("d", line(scr, y1));
    svg.append("path").attr("fill", "none").attr("stroke", c.course[1]).attr("stroke-width", 1).style("pointer-events", "none").attr("d", line(hr, y2));
  }

  // ---- the clicked moment, across everyone compared ----------------------------------------------
  function select(moment) {
    st.moment = moment;
    timelines();
    atRow();
    momentPanel();
    ctx.personChanged?.();
  }

  const kindWords = (k) => (k === "press" ? "pressed the button" : k === "eda" ? "a burst of skin responses (EDA moment)" : "a time on the timeline");

  function atRow() {
    const head = root.querySelector('.row-head[data-for="at"]');
    const show = Boolean(st.moment);
    if (head) head.hidden = !show;
    for (const el of cells("at")) el.hidden = !show;
    if (!show) return;
    const m = st.moment;
    const centerMin = Math.floor(m.sec / 60);
    if (head) head.querySelector("h2").textContent = `At ${when(m.sec)}: ${name(m.node)} ${kindWords(m.kind)}`;
    // One scale for the whole row, so a rise in one column reads against the others.
    const traces = new Map(st.compared.filter(hasEda).map((o) =>
      [o, pm.edaAround(b.eda, edaIx.lo[o], edaIx.hi[o], centerMin, AROUND_MIN, AROUND_MIN, st.which)]));
    const ymax = Math.max(1, ...[...traces.values()].flatMap((w) => w.map((v) => v?.scr ?? 0)));
    each("at", (o, el) => {
      const a = pm.atMoment(b, m, o, closeRssi, CASCADE_S, nBins, binS);
      const place = a.loc >= 0 ? esc(meta.locations[a.loc].label) : "not placed in a room";
      const lines = a.self
        ? [`<b>the clicked moment</b>`, place]
        : [
          `<span title="${a.rssi === null ? "" : `strongest signal ${a.rssi} dBm`}">${a.rssi === null ? "not close to" : `<b>${pm.closeWords(a.rssi, closeRssi)}</b> to`} ${name(m.node)}</span>`,
          place,
          a.pressGap === null ? "<span class='muted'>no press within 5 min</span>" : `<b class="pressed">pressed ${pm.gapWords(a.pressGap)}</b>`,
        ];
      el.innerHTML = `<div class="at-words">${lines.join(" · ")}</div>`;
      if (!traces.has(o)) {
        el.insertAdjacentHTML("beforeend", "<p class='muted'>No skin-response data.</p>");
        return;
      }
      miniTrace(el, o, traces.get(o), ymax);
    });
  }

  function miniTrace(el, o, w, ymax) {
    const c = ctx.colors;
    const width = el.clientWidth || 360;
    const h = 96;
    const svg = d3.select(el).append("svg").attr("width", "100%").attr("height", h);
    const x = d3.scaleLinear().domain([-AROUND_MIN, AROUND_MIN]).range([36, width - 10]);
    const y = d3.scaleLinear().domain([0, ymax]).nice().range([h - 20, 8]);
    w.forEach((v) => {
      if (v?.uncertain) svg.append("rect").attr("x", x(v.off) - 3).attr("width", 6).attr("y", 8).attr("height", h - 28).attr("fill", c.glow).attr("opacity", 0.15);
    });
    svg.append("g").attr("class", "axis").attr("transform", "translate(36,0)").call(d3.axisLeft(y).ticks(2).tickSize(3));
    svg.append("g").attr("class", "axis").attr("transform", `translate(0,${h - 20})`).call(d3.axisBottom(x).tickValues([-15, -5, 0, 5, 15]).tickFormat((d) => (d ? `${d > 0 ? "+" : ""}${d}` : "0 min")).tickSize(3));
    svg.append("line").attr("class", "cursor moment-line").attr("x1", x(0)).attr("x2", x(0)).attr("y1", 4).attr("y2", h - 20);
    const color = ctx.nodeCourse[o] < 0 ? c.unknown : c.course[ctx.nodeCourse[o] % 6];
    svg.append("path").attr("fill", "none").attr("stroke", color).attr("stroke-width", 2)
      .attr("d", d3.line().defined((v) => v && v.scr !== null).x((v) => x(v.off)).y((v) => y(v.scr))(w));
    svg.append("text").attr("x", 40).attr("y", 12).text("skin responses / min");
  }

  function momentPanel() {
    const section = $("#moment-section");
    const el = $("#person-moment");
    section.hidden = !st.moment || !st.compared.length;
    if (section.hidden) return;
    const { sec, kind, node: i } = st.moment;
    const bin = Math.min(nBins - 1, Math.floor(sec / binS));
    const rooms = pm.roomSeries(b, i, nBins);
    const loc = rooms[bin];
    const evs = pm.eventsAt(P.events, bin, loc);
    const place = loc >= 0 ? `${esc(meta.locations[loc].label)} (${esc(meta.zones[meta.locations[loc].zone])})` : "not placed in a room";
    const close = pm.closeAt(b, i, bin, closeRssi);
    const others = close.map(({ node: o, rssi }) => {
      const p = people[o];
      const gap = pm.nearestPress(b, o, sec, CASCADE_S);
      const w = p.survey?.[wave];
      return `<tr>
        <td>${swatch(o)}<b>${name(o)}</b></td>
        <td>${esc(ctx.courseName(ctx.nodeCourse[o]))}</td>
        <td title="strongest signal ${rssi} dBm">${pm.closeWords(rssi, closeRssi)}</td>
        <td>${gap === null ? "–" : `<b class="pressed">pressed ${pm.gapWords(gap)}</b>`}</td>
        <td>${pm.typeLabel(p.type) ?? "–"}</td>
        <td title="trust / lust in life, SD from the camp average">${signed(w?.trust?.[1], 1)} / ${signed(w?.lust?.[1], 1)}</td>
        <td title="D_academy_lenient">${p.membrane ? signed(p.membrane.D_academy_lenient, 0) : "–"}</td>
        <td>${st.compared.includes(o) ? "<span class='muted'>compared</span>" : `<button type="button" class="jump" data-node="${o}">+ compare</button>`}</td>
      </tr>`;
    }).join("");
    el.innerHTML = `
      <h3>${name(i)} ${kindWords(kind)}</h3>
      <p class="moment-when"><b>${when(sec)}</b> · ${esc(ctx.phaseName(bin))} · ${place}</p>
      <p>Programme: ${evs.length ? evs.map((e) => `<b>${esc(e.label)}</b> <span class="muted">(${esc(e.kind)}${e.end_known ? "" : ", end estimated"})</span>`).join("; ") : "<span class='muted'>no programme item here</span>"}</p>
      ${(() => {
        if (!ctx.moments) return "";
        const day = b.bins.day[bin];
        const ids = [i, ...close.map((c) => c.node)];
        const w = descriptionsOf(ctx.moments, { day }).filter((m) => ids.includes(m.node));
        return w.length ? `<h4>Written about this day, by them or the people close</h4><ul class="press-list">${w.map((m) => `<li><b>${name(m.node)}</b> <span class="muted">${esc(m.when ?? "")}</span><span class="desc">${esc(m.text)}</span></li>`).join("")}</ul>` : "";
      })()}
      <h4>Who was close to ${name(i)} in these 5 minutes</h4>
      ${close.length ? `<div class="scroll"><table class="close"><tr><th>person</th><th>course</th><th>how close</th><th>pressed within 5 min</th><th>type</th><th>trust / lust</th><th>membrane change</th><th></th></tr>${others}</table></div>` : "<p class='muted'>Nobody close in these 5 minutes.</p>"}
      <p class="caveat">Close means their tags' signal was strong in these 5 minutes. It cannot tell whether they faced each other or talked: walls, pockets and bodies change the signal.</p>
      <h4>Skin response and heart rate around this moment</h4>
      <div class="around"></div>
      <p class="caveat">The analysis of the whole camp found no rise in skin response at presses. One trace around one moment is a clue to look at, not proof. EDA moments use a working rule (skin responses at least ${rule.z} SD above the person's day, not adjusted for movement).</p>
      <p><button type="button" class="to-camp">See this moment on the Camp page</button></p>`;
    for (const btn of el.querySelectorAll(".jump")) btn.addEventListener("click", () => add(Number(btn.dataset.node)));
    el.querySelector(".to-camp").addEventListener("click", () => ctx.set({ tab: "camp", bin, playing: false }));
    around(el.querySelector(".around"), i, Math.floor(sec / 60), close.map((c) => c.node));
  }

  function around(el, i, centerMin, others) {
    const c = ctx.colors;
    if (!hasEda(i)) {
      el.innerHTML = "<p class='muted'>No skin-response data for this person.</p>";
      return;
    }
    const series = [{ node: i, own: true }, ...others.filter(hasEda).map((o) => ({ node: o }))];
    const data = series.map((s) => ({ ...s, w: pm.edaAround(b.eda, edaIx.lo[s.node], edaIx.hi[s.node], centerMin, AROUND_MIN, AROUND_MIN, st.which) }));
    const width = Math.min(560, el.clientWidth || 560);
    const h = 120;
    const svg = d3.select(el).append("svg").attr("width", width).attr("height", h * 2 + 30);
    const x = d3.scaleLinear().domain([-AROUND_MIN, AROUND_MIN]).range([40, width - 26]);
    const max = (f) => d3.max(data.flatMap((d) => d.w.map((v) => (v ? f(v) : null)).filter((v) => v !== null))) ?? 1;
    const min = (f) => d3.min(data.flatMap((d) => d.w.map((v) => (v ? f(v) : null)).filter((v) => v !== null))) ?? 0;
    const panels = [["skin responses / min", (v) => v.scr, 0, d3.scaleLinear().domain([0, Math.max(1, max((v) => v.scr))]).nice().range([h, 14])],
      ["heart rate", (v) => v.hr, h + 20, d3.scaleLinear().domain([Math.min(60, min((v) => v.hr)), Math.max(100, max((v) => v.hr))]).nice().range([2 * h + 6, h + 34])]];
    for (const [label, f, top, y] of panels) {
      svg.append("text").attr("x", 40).attr("y", top + 10).text(label);
      svg.append("g").attr("class", "axis").attr("transform", "translate(40,0)").call(d3.axisLeft(y).ticks(3).tickSize(3));
      for (const d of data) {
        d.w.forEach((v, k) => {
          if (v?.uncertain && d.own) svg.append("rect").attr("x", x(k - AROUND_MIN) - 3).attr("width", 6).attr("y", y.range()[1]).attr("height", y.range()[0] - y.range()[1]).attr("fill", c.glow).attr("opacity", 0.15);
        });
        const path = d3.line().defined((v) => v && f(v) !== null).x((v) => x(v.off)).y((v) => y(f(v)))(d.w);
        svg.append("path").attr("fill", "none").attr("stroke", d.own ? c.accent : c.ink3).attr("stroke-width", d.own ? 2 : 1).attr("opacity", d.own ? 1 : 0.6).attr("d", path);
      }
    }
    svg.append("line").attr("class", "cursor").attr("x1", x(0)).attr("x2", x(0)).attr("y1", 12).attr("y2", 2 * h + 6);
    svg.append("g").attr("class", "axis").attr("transform", `translate(0,${2 * h + 8})`).call(d3.axisBottom(x).ticks(6).tickFormat((d) => `${d > 0 ? "+" : ""}${d} min`).tickSize(3));
    if (series.length > 1) {
      d3.select(el).append("p").attr("class", "muted").text(`Blue: ${name(i)}. Grey: the ${series.length - 1} close ${series.length === 2 ? "person" : "people"} with skin-response data. Shaded: this person's clock is uncertain there.`);
    }
  }

  // ---- special moments over time -----------------------------------------------------------------
  let campCache = null;
  function campMeans() {
    const key = st.which;
    if (campCache?.key === key) return campCache;
    const pressArrays = [];
    const edaArrays = [];
    const pressPh = [];
    const edaPh = [];
    const nPh = meta.phases.length;
    for (let o = 0; o < nNodes; o++) {
      if (isStaff(o)) continue;
      if (people[o].self_report) {
        const secs = pm.pressesOf(b, o);
        pressArrays.push(pm.countBy(secs.map((s) => b.bins.day[Math.min(nBins - 1, Math.floor(s / binS))]), nDays));
        pressPh.push(pm.countBy(secs.map((s) => b.bins.phase[Math.min(nBins - 1, Math.floor(s / binS))]), nPh));
      }
      if (hasEda(o)) {
        const ms = moments(o);
        edaArrays.push(pm.countBy(ms.map((m) => dayOfMin(m.min)), nDays));
        edaPh.push(pm.countBy(ms.map((m) => b.bins.phase[Math.min(nBins - 1, Math.floor(m.min * binsPerMin))]), nPh));
      }
    }
    campCache = {
      key,
      press: pm.meanCounts(pressArrays, nDays), eda: pm.meanCounts(edaArrays, nDays),
      pressPh: pm.meanCounts(pressPh, nPh), edaPh: pm.meanCounts(edaPh, nPh),
    };
    return campCache;
  }

  function distributions() {
    const camp = campMeans();
    const c = ctx.colors;
    const nPh = meta.phases.length;
    each("dist", (i, el) => {
      el.innerHTML = "";
      const secs = pm.pressesOf(b, i);
      const ms = hasEda(i) ? moments(i) : [];
      const own = {
        press: pm.countBy(secs.map((s) => b.bins.day[Math.min(nBins - 1, Math.floor(s / binS))]), nDays),
        eda: pm.countBy(ms.map((m) => dayOfMin(m.min)), nDays),
        pressPh: pm.countBy(secs.map((s) => b.bins.phase[Math.min(nBins - 1, Math.floor(s / binS))]), nPh),
        edaPh: pm.countBy(ms.map((m) => b.bins.phase[Math.min(nBins - 1, Math.floor(m.min * binsPerMin))]), nPh),
      };
      const chart = (title, labels, series) => {
        const width = el.clientWidth || 360;
        const h = 120;
        const svg = d3.select(el).append("svg").attr("width", "100%").attr("height", h);
        svg.append("text").attr("x", 36).attr("y", 11).text(title);
        const x0 = d3.scaleBand().domain(labels.map((_, k) => k)).range([36, width - 8]).padding(0.2);
        const x1 = d3.scaleBand().domain(series.map((_, k) => k)).range([0, x0.bandwidth()]).padding(0.1);
        const ymax = d3.max(series.flatMap((s) => [...s.own, ...s.camp.map((v) => v ?? 0)])) || 1;
        const y = d3.scaleLinear().domain([0, ymax]).nice().range([h - 20, 18]);
        svg.append("g").attr("class", "axis").attr("transform", "translate(36,0)").call(d3.axisLeft(y).ticks(3).tickSize(3));
        svg.append("g").attr("class", "axis").attr("transform", `translate(0,${h - 20})`).call(d3.axisBottom(x0).tickFormat((k) => labels[k]).tickSize(0));
        series.forEach((s, j) => {
          labels.forEach((lab, k) => {
            const v = s.own[k];
            svg.append("rect").attr("x", x0(k) + x1(j)).attr("width", x1.bandwidth()).attr("y", y(v)).attr("height", y(0) - y(v)).attr("rx", 1.5).attr("fill", s.fill)
              .on("mousemove", (ev) => ctx.tip.show(`<b>${esc(lab)}</b><br>${s.name}: ${v} (camp average per person ${fmt(s.camp[k], 2)})`, ev.clientX, ev.clientY))
              .on("mouseleave", () => ctx.tip.hide());
            if (s.camp[k] !== null) {
              svg.append("line").attr("x1", x0(k) + x1(j)).attr("x2", x0(k) + x1(j) + x1.bandwidth()).attr("y1", y(s.camp[k])).attr("y2", y(s.camp[k]))
                .attr("stroke", c.ink1).attr("stroke-width", 1.5);
            }
          });
        });
      };
      const series = (a, b2) => [
        { name: "their presses", own: own[a], camp: camp[a], fill: c.accent },
        ...(hasEda(i) ? [{ name: "their EDA moments", own: own[b2], camp: camp[b2], fill: c.glow }] : []),
      ];
      chart("per camp day", meta.days.map((d) => d.label.slice(4, 6)), series("press", "eda"));
      chart("by time of day", meta.phases, series("pressPh", "edaPh"));
      el.insertAdjacentHTML("beforeend", `<p class="legend-line"><span class="swatch" style="background:${c.accent}"></span>presses
        ${hasEda(i) ? `<span class="swatch" style="background:${c.glow}"></span>EDA moments` : ""}
        <span class="swatch line" style="background:${c.ink1}"></span>camp average per person</p>`);
    });
  }

  // ---- render ------------------------------------------------------------------------------------
  function render() {
    rendered = true;
    chips();
    picker();
    controls();
    grid();
    if (!st.compared.length) { momentPanel(); return; }
    heads();
    profiles();
    membranes();
    theirPeople();
    words();
    timelines();
    atRow();
    momentPanel();
    distributions();
  }

  // A person's EDA moments (the self-reports view lists them for picked people); null without EDA.
  ctx.edaMomentsOf = (node) => (hasEda(node) ? moments(node) : null);

  // Who the page is about, for the link: the clicked moment's person, else the first compared.
  ctx.currentPerson = () => st.moment?.node ?? st.compared[0] ?? null;

  // From the camp (double-click, or a link): add the person and, with a time, mark it.
  ctx.openPerson = (node, bin) => {
    if (isStaff(node)) return;
    st.moment = bin === undefined ? null : { sec: bin * binS, kind: "time", node };
    if (st.moment) st.day = b.bins.day[Math.min(nBins - 1, bin)];
    rendered = false;
    ctx.set({ tab: "person", picked: ctx.state?.picked?.includes(node) ? ctx.state.picked : [...(ctx.state?.picked ?? []), node] });
  };

  function update(state, _p, _e, changed) {
    const key = state.picked.join(",");
    const pickedChanged = key !== comparedKey;
    comparedKey = key;
    st.compared = state.picked.filter((i) => !isStaff(i));
    if (st.moment && !st.compared.includes(st.moment.node)) st.moment = null;
    if (state.tab !== "person") { if (pickedChanged) rendered = false; return; }
    const rssiChanged = closeRssi !== state.closeRssi;
    closeRssi = state.closeRssi;
    if (!rendered || pickedChanged || changed.has("tab") || changed.has("theme")) render();
    else if (rssiChanged) { timelines(); atRow(); momentPanel(); theirPeople(); }
  }

  return { update };
}
