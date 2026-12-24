import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

export function isEscape(event: KeyboardEvent) {
  return (
    event.key === "Escape" ||
    (event.key === "[" &&
      event.ctrlKey &&
      !event.shiftKey &&
      !event.altKey &&
      !event.metaKey)
  );
}

interface DialogProps {
  class: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  close: () => void;
  dismissible?: boolean;
  onKeyDown?: (event: KeyboardEvent) => void;
  view?: string;
  children: ComponentChildren;
}

export function Dialog({
  close,
  dismissible = true,
  onKeyDown,
  view,
  children,
  ...attributes
}: DialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  useLayoutEffect(() => {
    dialog.current?.querySelector<HTMLElement>("[data-initial-focus]")?.focus();
  }, [view]);

  function dismiss(event: Event) {
    event.preventDefault();
    if (dismissible) close();
  }
  return (
    <dialog
      {...attributes}
      ref={dialog}
      onCancel={dismiss}
      onKeyDown={(event) => {
        if (event.defaultPrevented || event.isComposing) return;
        onKeyDown?.(event);
        if (!event.defaultPrevented && isEscape(event)) dismiss(event);
      }}
    >
      {children}
    </dialog>
  );
}
