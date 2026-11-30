// Tells the stylesheet when the on-screen keyboard is up. Android shrinks the page then, which would
// lift the fixed tab bar onto whatever is being typed.

/** The keyboard takes far more than this; browser bars and rotation rounding take less. */
const KEYBOARD_MIN_PX = 150;
const typing = new Set(["text", "search", "email", "url", "tel", "password", "number", ""]);

export function keyboardOpen(fullHeight: number, height: number, editing: boolean): boolean {
  return editing && fullHeight - height > KEYBOARD_MIN_PX;
}

export function editsText(element: { tagName?: string; type?: string; isContentEditable?: boolean } | null): boolean {
  if (!element) return false;
  if (element.isContentEditable || element.tagName === "TEXTAREA") return true;
  return element.tagName === "INPUT" && typing.has(element.type ?? "");
}

/** Sets data-keyboard="open" on the root element while the keyboard is up. Returns the cleanup. */
export function watchKeyboard(): () => void {
  const viewport = window.visualViewport;
  const height = () => viewport?.height ?? window.innerHeight;
  let width = window.innerWidth;
  let full = height();
  const update = () => {
    // A rotation or a window resize starts over: the old full height says nothing about the new one.
    if (window.innerWidth !== width) {
      width = window.innerWidth;
      full = height();
    }
    full = Math.max(full, height());
    const open = keyboardOpen(full, height(), editsText(document.activeElement as HTMLInputElement | null));
    if (open) document.documentElement.setAttribute("data-keyboard", "open");
    else document.documentElement.removeAttribute("data-keyboard");
  };
  const later = () => { window.setTimeout(update, 0); };
  viewport?.addEventListener("resize", update);
  window.addEventListener("resize", update);
  document.addEventListener("focusin", later);
  document.addEventListener("focusout", later);
  return () => {
    viewport?.removeEventListener("resize", update);
    window.removeEventListener("resize", update);
    document.removeEventListener("focusin", later);
    document.removeEventListener("focusout", later);
    document.documentElement.removeAttribute("data-keyboard");
  };
}
