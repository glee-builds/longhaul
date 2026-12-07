import { h } from "../ui.js";

export function render(root) {
  root.append(h("h1", null, "Program"), h("p", { class: "muted" }, "Coming in this phase"));
}
