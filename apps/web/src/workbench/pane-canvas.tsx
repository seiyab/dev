import type { ComponentChildren } from "preact";
import type { Layout, TerminalResource } from "@workbench/protocol";
import { placements, type Rect } from "#src/layout.js";
import { renderView, type View, type ViewHandle } from "./views.js";

import styles from "./pane-canvas.module.css";

function paneStyle(rect: Rect) {
  return {
    left: `calc(${rect.x * 100}% + 2px)`,
    top: `calc(${rect.y * 100}% + 2px)`,
    width: `calc(${rect.width * 100}% - 4px)`,
    height: `calc(${rect.height * 100}% - 4px)`,
  };
}

export function PaneCanvas({
  layout,
  terminals,
  dialogOpen,
  focus,
  closePane,
  onAuthRequired,
  register,
  children,
}: {
  layout: Layout<View> | null;
  terminals: TerminalResource[];
  dialogOpen: boolean;
  focus: (id: string) => void;
  closePane: (id: string) => void;
  onAuthRequired: () => void;
  register: (id: string, handle: ViewHandle | null) => void;
  children: ComponentChildren;
}) {
  const positions = placements(layout?.root ?? null);
  const zoomedId = layout?.zoomedId;
  return (
    <div class={styles.canvas}>
      {positions.map(({ node, rect }) => {
        if (node.type !== "pane") return null;
        const { view } = node;
        const active = layout?.activeId === node.id;
        const { title, modal, content } = renderView(view, terminals, {
          active: active && !dialogOpen,
          onFocus: () => focus(node.id),
          onClose: () => closePane(node.id),
          onAuthRequired,
          register: (handle) => register(node.id, handle),
        });
        const hidden = !!zoomedId && zoomedId !== node.id;
        return (
          <section
            key={node.id}
            inert={dialogOpen && !modal}
            data-pane-id={node.id}
            data-terminal-id={
              view.kind === "terminal" ? view.terminalId : undefined
            }
            aria-label={title}
            data-active={active}
            class={`${styles.pane} ${active ? styles.activePane : ""}`}
            style={{
              ...paneStyle(
                zoomedId === node.id
                  ? { x: 0, y: 0, width: 1, height: 1 }
                  : rect,
              ),
              display: hidden ? "none" : undefined,
            }}
          >
            {content}
          </section>
        );
      })}
      {!layout?.root && children}
    </div>
  );
}
