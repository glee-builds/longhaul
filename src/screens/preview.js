import { h } from "../ui.js";

export function render(root) {
  root.append(h("h1", null, "Workout preview"), h("p", { class: "muted" }, "Coming in this phase"));
}
