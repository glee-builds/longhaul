// Tiny DOM helpers. No DOM access at module top level, so this imports in Node.

// h("div", { class: "card", onclick: fn }, "text", childNode, [more])
export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === "class") el.className = v;
    else if (v === true) el.setAttribute(k, "");
    else el.setAttribute(k, v);
  }
  const add = (c) => {
    if (Array.isArray(c)) c.forEach(add);
    else if (c != null && c !== false) el.append(c);
  };
  children.forEach(add);
  return el;
}

export function clear(node) {
  node.replaceChildren();
  return node;
}

// Shows a message for a few seconds. opts: { action: "Update", onAction: fn, ms }. Returns a dismiss function.
export function toast(text, opts = {}) {
  const box = document.getElementById("toasts") ?? document.body;
  const el = h("div", { class: "toast", role: "status" }, h("span", null, text));
  const dismiss = () => el.remove();
  if (opts.action) el.append(h("button", { type: "button", onclick: () => { dismiss(); opts.onAction?.(); } }, opts.action));
  box.append(el);
  if (opts.ms !== 0) setTimeout(dismiss, opts.ms ?? 4000);
  return dismiss;
}

// 22.5 -> "22.5", 20 -> "20"
export function fmtWeight(lb) {
  return String(Math.round(lb * 100) / 100);
}

// Same as h() but for SVG elements (needs the SVG namespace).
export function svg(tag, attrs, ...children) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs ?? {})) if (v != null && v !== false) el.setAttribute(k, v === true ? "" : v);
  children.flat().forEach((c) => c != null && c !== false && el.append(c));
  return el;
}

// 95 -> "1:35"
export function fmtTime(sec) {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

// ---- shared pieces: icons, exercise pictures, progress bars, state badges ----

// 24x24 line icons drawn for this app; decorative, so the text beside them carries the meaning.
const ICONS = {
  back: "M15 5l-7 7 7 7",
  pause: "M8 5v14M16 5v14",
  play: "M7 4.5v15l12-7.5z",
  skip: "M5 5l10 7-10 7zM19 5v14",
  check: "M4.5 12.5l5 5 10-11",
  today: "M3 18h18M7 18a5 5 0 0 1 10 0M12 5v3M4.9 10.4l2.1 1.4M19.1 10.4L17 11.8",
  programs: "M4 5h16v4H4zM4 11h16v4H4zM4 17h10v3H4z",
  progress: "M5 20V11M12 20V5M19 20v-6",
  settings: "M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4",
  refresh: "M20 12a8 8 0 1 1-2.5-5.8M20 4v5h-5",
  clock: "M12 7v5l3 2M12 21a9 9 0 1 1 0-18 9 9 0 0 1 0 18z",
};
export function icon(name, cls = "icon") {
  return svg("svg", { class: cls, viewBox: "0 0 24 24", "aria-hidden": "true", focusable: "false" },
    svg("path", { d: ICONS[name] }));
}

// The app's sun-over-a-dumbbell mark, for exercises without a picture.
const mark = () => svg("svg", { viewBox: "0 0 100 100", class: "pic-mark", "aria-hidden": "true", focusable: "false" },
  svg("path", { d: "M32 56a18 18 0 0 1 36 0z", class: "pic-mark-sun" }),
  svg("rect", { x: 14, y: 54, width: 72, height: 5, rx: 2.5 }),
  svg("rect", { x: 21, y: 42, width: 8, height: 29, rx: 3 }), svg("rect", { x: 71, y: 42, width: 8, height: 29, rx: 3 }));

// A framed exercise picture. size: "xs" | "sm" | "md" | "lg" | "hero"; CSS fixes the box so nothing jumps.
// swap: two pictures crossfade start/end (side by side when motion is reduced). alt is "" when the name is beside it.
export function picture(ex, { size = "sm", swap = false, lazy = true, alt = "" } = {}) {
  const files = ex?.images ?? [];
  if (!files.length) return h("div", { class: `pic pic-${size} pic-none`, "aria-hidden": "true" }, mark());
  const img = (f, cls) => h("img", { class: cls, src: `images/exercises/${f}`, width: "512", height: "512", alt, loading: lazy ? "lazy" : null, decoding: "async" });
  if (swap && files.length > 1) {
    return h("div", { class: `pic pic-${size} pic-swap` }, img(files[0], "pic-a"), img(files[1], "pic-b"));
  }
  return h("div", { class: `pic pic-${size}` }, img(files[0], null));
}

// A wide light-blue picture area that leads a card; decorative, because the names are written below it.
// One picture per exercise; pictures that do not fit wrap onto a hidden line (see .banner), so none is cut in half.
export function banner(exercises, { size = "", lazy = false } = {}) {
  const files = [...new Set(exercises.map((ex) => ex?.images?.[0]).filter(Boolean))];
  const cls = `banner${size ? ` banner-${size}` : ""}`;
  if (!files.length) return h("div", { class: `${cls} banner-none`, "aria-hidden": "true" }, mark());
  return h("div", { class: cls, "aria-hidden": "true" },
    files.map((f) => h("img", { src: `images/exercises/${f}`, width: "512", height: "512", alt: "", loading: lazy ? "lazy" : null, decoding: "async" })));
}

// A row of buttons, one picked (aria-pressed). options: [[value, text], ...]. current may be null (none picked).
export function segmented(label, options, current, onPick) {
  const group = h("div", { class: "seg", role: "group", "aria-label": label });
  const buttons = options.map(([value, text]) => h("button", {
    type: "button", class: "btn seg-btn", "aria-pressed": String(value === current),
    onclick: () => {
      buttons.forEach((b, i) => b.setAttribute("aria-pressed", String(options[i][0] === value)));
      onPick(value);
    },
  }, text));
  group.append(...buttons);
  return group;
}

// A number in bold with a small caption under it.
export const chip = (value, caption, cls = "") =>
  h("div", { class: `chip ${cls}`.trim() }, h("span", { class: "chip-value" }, value), h("span", { class: "chip-cap" }, caption));

// Thin progress bar. The same numbers must also be written as text nearby.
export function bar(value, max, label) {
  const pct = max > 0 ? Math.min(100, Math.max(0, (100 * value) / max)) : 0;
  return h("div", { class: "bar", role: "progressbar", "aria-label": label, "aria-valuemin": "0", "aria-valuemax": String(max), "aria-valuenow": String(value) },
    h("span", { class: "bar-fill", style: `width:${pct}%` }));
}

// Program state as a word plus a shape, never colour alone.
const BADGES = { current: ["Active", "play"], "in-progress": ["Paused", "clock"], completed: ["Completed", "check"], "not-started": ["Not started", null] };
export function badge(state) {
  const [text, ic] = BADGES[state] ?? [state, null];
  return h("span", { class: `badge badge-${state}` }, ic && icon(ic, "icon badge-icon"), text);
}
