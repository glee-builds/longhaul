import { h } from "../ui.js";

export function render(root) {
  root.append(h("h1", null, "Workout"), h("p", { class: "muted" }, "Coming in this phase"), h("a", { class: "btn", href: "#/today" }, "Back"));
}
