import type { ComponentChildren } from "preact";
import type { Layout, TerminalResource } from "@workbench/protocol";
import { splitRect, placements, type Rect } from "#src/layout.js";
import { views, type ViewHandle } from "./views.js";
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
  preview,
  children,
}: {
  layout: Layout | null;
  terminals: TerminalResource[];
  dialogOpen: boolean;
  focus: (id: string) => void;
  closePane: (id: string) => void;
  onAuthRequired: () => void;
  register: (id: string, handle: ViewHandle | null) => void;
  preview?: { axis: "x" | "y"; picker: ComponentChildren };
  children: ComponentChildren;
}) {
  const positions = placements(layout?.root ?? null);
  let pickerRect: Rect = { x: 0, y: 0, width: 1, height: 1 };
  const target = positions.find((p) => p.node.id === layout?.activeId);
  if (preview && target)
    [target.rect, pickerRect] = splitRect(target.rect, preview.axis, 0.5);
  const zoomedId = preview ? null : layout?.zoomedId;
  return (
    <div class={styles.canvas}>
      {positions.map(({ node, rect }) => {
        if (node.type !== "pane") return null;
        const { view } = node;
        const definition = views[view.kind];
        const View = definition.render;
        const title = definition.label(view, terminals);
        const hidden = !!zoomedId && zoomedId !== node.id;
        return (
          <section
            key={node.id}
            inert={!!preview}
            data-pane-id={node.id}
            data-terminal-id={
              view.kind === "terminal" ? view.terminalId : undefined
            }
            aria-label={title}
            data-active={!preview && layout?.activeId === node.id}
            class={`${styles.pane} ${!preview && layout?.activeId === node.id ? styles.activePane : ""}`}
            style={{
              ...paneStyle(
                zoomedId === node.id
                  ? { x: 0, y: 0, width: 1, height: 1 }
                  : rect,
              ),
              display: hidden ? "none" : undefined,
            }}
          >
            <View
              view={view}
              title={title}
              active={!preview && layout?.activeId === node.id && !dialogOpen}
              onFocus={() => focus(node.id)}
              onClose={() => closePane(node.id)}
              onAuthRequired={onAuthRequired}
              register={(handle) => register(node.id, handle)}
            />
          </section>
        );
      })}
      {preview && (
        <section
          class={styles.pane + " " + styles.activePane}
          style={paneStyle(pickerRect)}
        >
          {preview.picker}
        </section>
      )}
      {!preview && !layout?.root && children}
    </div>
  );
}
