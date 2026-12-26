// In-page confirm dialog. (The browser's own confirm() is titled "localhost:3000 says".)
export function confirmDialog(message: string, ok: string): Promise<boolean> {
  return new Promise((resolve) => {
    const dialog = document.createElement("dialog");
    const text = document.createElement("p");
    text.textContent = message;
    const row = document.createElement("form");
    row.method = "dialog";
    const make = (label: string, value: string, className: string) => {
      const b = document.createElement("button");
      Object.assign(b, { textContent: label, value, className });
      row.append(b);
    };
    make("Cancel", "cancel", "secondary");
    make(ok, "ok", "");
    dialog.append(text, row);
    dialog.onclose = () => { dialog.remove(); resolve(dialog.returnValue === "ok"); }; // Esc leaves returnValue empty
    document.body.append(dialog);
    dialog.showModal();
  });
}
(window as any).confirmDialog = confirmDialog;

/**
 * A popover sits above everything, so it is placed by hand next to its button (above it if there is no room below), and
 * follows the button when something scrolls.
 */
export function anchorPopover(pop: HTMLElement, anchor: HTMLElement, align: "left" | "right" = "left") {
  const place = () => {
    if (!pop.isConnected || !pop.matches(":popover-open")) return removeEventListener("scroll", place, true);
    const at = anchor.getBoundingClientRect();
    const below = at.bottom + 4 + pop.offsetHeight <= innerHeight;
    pop.style.top = `${Math.max(8, below ? at.bottom + 4 : at.top - 4 - pop.offsetHeight)}px`;
    pop.style.left = `${Math.max(8, Math.min(align === "left" ? at.left : at.right - pop.offsetWidth, innerWidth - pop.offsetWidth - 8))}px`;
  };
  pop.addEventListener("toggle", () => {
    if (!pop.matches(":popover-open")) return removeEventListener("scroll", place, true);
    place();
    addEventListener("scroll", place, true); // true: scrolling panels don't bubble
  });
}
