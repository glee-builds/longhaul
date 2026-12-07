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

// Decorative picture of an exercise, only when drawings/<id>.svg exists (listed in data.drawings).
// The box has a fixed aspect ratio (see .drawing in styles.css) so the screen does not jump on load.
export function drawing(data, id, cls = "") {
  if (!data?.drawings?.has(id)) return null;
  return h("img", { class: `drawing ${cls}`.trim(), src: `drawings/${id}.svg`, alt: "", width: 240, height: 160 });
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

// 95 -> "1:35"
export function fmtTime(sec) {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
