import { h } from "../ui.js";

export function render(root) {
  root.append(h("h1", null, "Today"), h("p", { class: "muted" }, "Coming in this phase"));
}
