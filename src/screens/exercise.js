// One exercise: how to do it, the working weight, weight over time, and the last sessions.
import { exerciseHistory, liftLog } from "../engine/stats.js";
import { h, svg, fmtWeight, icon, banner } from "../ui.js";

const fmtDate = (d) => new Date(d).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });

// Small line chart of weight per session. Decorative: the same facts are written below it.
function chart(points) {
  const W = 300, H = 120, pad = 12;
  const ws = points.map((p) => p.weight);
  const lo = Math.min(...ws), hi = Math.max(...ws), span = hi - lo || 1;
  const xy = points.map((p, i) => [pad + (i * (W - 2 * pad)) / (points.length - 1), H - pad - ((p.weight - lo) / span) * (H - 2 * pad)]);
  return svg("svg", { viewBox: `0 0 ${W} ${H}`, class: "chart", "aria-hidden": "true", focusable: "false" },
    svg("polyline", { points: xy.map((p) => p.join(",")).join(" "), class: "chart-line" }),
    xy.map(([x, y]) => svg("circle", { cx: x, cy: y, r: 4, class: "chart-dot" })));
}

const SHOWN = 10;

// One set as a chip: "12 × 20 lb", "12 reps" (no weight), "Hold" (timed). Never colour alone: tags say Best / Record.
function setText(x) {
  if (x.reps == null) return "Hold";
  return x.weight != null ? `${x.reps} × ${fmtWeight(x.weight)} lb` : `${x.reps} reps`;
}
function bestText(r) {
  const base = r.reps == null ? "Best: a hold" : r.weight != null ? `Best: ${r.reps} reps at ${fmtWeight(r.weight)} lb` : `Best: ${r.reps} reps`;
  return `${base}, ${fmtDate(r.date)}`;
}
function logRow(r, i, log) {
  const chips = r.sets.map((x, k) => {
    const isRecord = i === log.recordSession && k === log.record.index;
    const isBest = k === r.best;
    return h("li", { class: `set-chip${isBest ? " is-best" : ""}${isRecord ? " is-record" : ""}` },
      h("span", { class: "set-val" }, setText(x)),
      isRecord ? h("span", { class: "set-tag" }, "Record") : isBest && r.sets.length > 1 ? h("span", { class: "set-tag" }, "Best") : null);
  });
  const inner = [h("strong", { class: "log-date" }, fmtDate(r.date)), h("ul", { class: "set-chips", "aria-label": `${r.sets.length} ${r.sets.length === 1 ? "set" : "sets"}` }, chips)];
  return r.sessionId
    ? h("li", { class: "log-row" }, h("a", { class: "log-link", href: `#/session/${r.sessionId}` }, inner))
    : h("li", { class: "log-row" }, h("div", { class: "log-link" }, inner));
}
function historySection(sessions, exerciseId) {
  const log = liftLog(sessions, exerciseId);
  if (!log.sessions.length) return h("p", { class: "muted" }, "No sets logged yet. They show up here after your first workout with this move.");
  const list = h("ul", { class: "card log-list" });
  const paint = (all) => {
    list.replaceChildren(...(all ? log.sessions : log.sessions.slice(0, SHOWN)).map((r) => logRow(r, log.sessions.indexOf(r), log)));
  };
  paint(false);
  const more = log.sessions.length > SHOWN
    ? h("button", { class: "btn log-more", type: "button", onclick: (e) => { paint(true); e.currentTarget.remove(); } }, `Show all ${log.sessions.length} sessions`)
    : null;
  return h("div", { class: "stack" }, h("p", { class: "log-best" }, bestText(log.record)), list, more);
}

export async function render(root, ctx) {
  const ex = ctx.data.exercisesById[ctx.params.id];
  if (!ex) {
    root.append(h("h1", null, "Exercise not found"),
      h("div", { class: "card stack" }, h("p", null, "We don't have an exercise with that name."),
        h("a", { class: "btn btn-primary", href: "#/progress" }, "Back to Progress")));
    return;
  }
  const state = await ctx.store.get("exerciseStates", ex.id);
  const allSessions = await ctx.store.all("sessions");
  const history = exerciseHistory(allSessions, ex.id);
  const points = history.filter((s) => s.weight != null);
  const unit = ex.loadType === "pair" ? " each hand" : "";

  // Start and end position side by side, each captioned; one picture for holds; nothing for the few without.
  const files = ex.images ?? [];
  const captions = files.length > 1 ? ["Start", "End"] : ["Position"];
  const pictures = files.length
    ? h("div", { class: `ex-pics ex-pics-${files.length}` }, files.map((f, i) => h("figure", { class: "ex-pic" },
      h("div", { class: "pic pic-fill" }, h("img", { src: `images/exercises/${f}`, width: "512", height: "512", alt: `${ex.name}, ${captions[i].toLowerCase()} position`, decoding: "async" })),
      h("figcaption", null, captions[i]))))
    : h("div", { class: "ex-pics ex-pics-none" }, banner([ex])); // no picture: the app's mark, never an empty box
  // Came here from another screen: go back there. Opened directly: Progress.
  const back = (e) => { if (history.length > 1) { e.preventDefault(); history.back(); } };

  root.append(h("div", null, // h() drops the null parts
    h("a", { class: "back", href: "#/progress", onclick: back }, icon("back"), "Back"),
    h("h1", null, ex.name),
    pictures,
    state?.weight != null ? h("p", { class: "ex-weight" }, `Working weight: ${fmtWeight(state.weight)} lb${unit}`) : null,
    h("div", { class: "card stack ex-how" },
      h("p", null, ex.intro),
      h("p", { class: "muted" }, `Tip: ${ex.tip}`),
      h("h2", { class: "ex-sub" }, "Cues"),
      h("ul", { class: "cues" }, (ex.cues ?? []).map((c) => h("li", null, c)))),
    h("h2", null, "Weight over time"),
    points.length >= 2
      ? h("div", { class: "card stack" }, chart(points),
        h("p", { class: "muted" }, `From ${fmtWeight(points[0].weight)} lb on ${fmtDate(points[0].date)} to ${fmtWeight(points.at(-1).weight)} lb on ${fmtDate(points.at(-1).date)}, across ${points.length} sessions.`))
      : h("p", { class: "muted" }, "Do this exercise with weight in two or more workouts to see a chart."),
    h("h2", null, "History"),
    historySection(allSessions, ex.id)));
}
