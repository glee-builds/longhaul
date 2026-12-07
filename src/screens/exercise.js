// One exercise: how to do it, the working weight, weight over time, and the last sessions.
import { exerciseHistory } from "../engine/stats.js";
import { describeSets } from "./summary.js";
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

export async function render(root, ctx) {
  const ex = ctx.data.exercisesById[ctx.params.id];
  if (!ex) {
    root.append(h("h1", null, "Exercise not found"),
      h("div", { class: "card stack" }, h("p", null, "We don't have an exercise with that name."),
        h("a", { class: "btn btn-primary", href: "#/progress" }, "Back to Progress")));
    return;
  }
  const state = await ctx.store.get("exerciseStates", ex.id);
  const history = exerciseHistory(await ctx.store.all("sessions"), ex.id);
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
    h("h2", null, "Recent sessions"),
    history.length
      ? h("ul", { class: "card recent" }, history.slice(-5).reverse().map((s) => h("li", null,
        h("strong", null, fmtDate(s.date)),
        h("span", { class: "muted" }, `${s.sets.length} ${s.sets.length === 1 ? "set" : "sets"}: ${describeSets(s.sets)}`))))
      : h("p", { class: "muted" }, "Not done yet.")));
}
