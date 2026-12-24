import type { ComponentChildren } from "preact";
import type { Layout, TerminalResource } from "@workbench/protocol";
import { placements, type Rect } from "#src/layout.js";
import { TerminalPane, type TerminalHandle } from "#src/terminal-pane.js";
import styles from "./terminal-canvas.module.css";

function paneStyle(rect: Rect) {
  return {
    left: `calc(${rect.x * 100}% + 2px)`,
    top: `calc(${rect.y * 100}% + 2px)`,
    width: `calc(${rect.width * 100}% - 4px)`,
    height: `calc(${rect.height * 100}% - 4px)`,
  };
}

export function TerminalCanvas({
  layout,
  terminals,
  dialogOpen,
  focus,
  closePane,
  onAuthRequired,
  register,
  children,
}: {
  layout: Layout | null;
  terminals: TerminalResource[];
  dialogOpen: boolean;
  focus: (id: string) => void;
  closePane: (id: string) => void;
  onAuthRequired: () => void;
  register: (id: string, handle: TerminalHandle | null) => void;
  children: ComponentChildren;
}) {
  const positions = placements(layout?.root ?? null);
  return (
    <div class={styles.canvas}>
      {positions
        .filter((p) => p.node.type === "terminal")
        .map(({ node, rect }) => {
          const title = terminals.find((t) => t.id === node.id)?.title;
          const hidden = !!layout?.zoomedId && layout.zoomedId !== node.id;
          return (
            <section
              key={node.id}
              data-pane-id={node.id}
              aria-label={title}
              data-active={layout?.activeId === node.id}
              class={`${styles.pane} ${layout?.activeId === node.id ? styles.activePane : ""}`}
              style={{
                ...paneStyle(
                  layout?.zoomedId === node.id
                    ? { x: 0, y: 0, width: 1, height: 1 }
                    : rect,
                ),
                display: hidden ? "none" : undefined,
              }}
            >
              <TerminalPane
                id={node.id}
                title={title ?? "Terminal"}
                active={layout?.activeId === node.id && !dialogOpen}
                onFocus={() => focus(node.id)}
                onClose={() => closePane(node.id)}
                onAuthRequired={onAuthRequired}
                register={(handle) => register(node.id, handle)}
              />
            </section>
          );
        })}
      {!layout?.root && children}
    </div>
  );
}
