import type { TerminalResource, ViewSpec } from "@workbench/protocol";
import { TerminalView, type TerminalHandle } from "#src/terminal-view.js";

import { ViewPicker, type PickerView } from "./view-picker.js";

export type View = ViewSpec | PickerView;

export interface ViewHandle {
  focus: () => void;
  terminal?: TerminalHandle;
}

interface ViewProps {
  active: boolean;
  onFocus: () => void;
  onClose: () => void;
  onAuthRequired: () => void;
  register: (handle: ViewHandle | null) => void;
}

interface ViewDefinition {
  title: string;
  key: string;
  label: (view: ViewSpec, terminals: TerminalResource[]) => string;
  render: (
    props: ViewProps & { view: ViewSpec; title: string },
  ) => preact.JSX.Element;
}

const views: Record<ViewSpec["kind"], ViewDefinition> = {
  terminal: {
    title: "Terminal",
    key: "t",
    label: (view, terminals) =>
      terminals.find((t) => t.id === view.terminalId)?.title ?? "Terminal",
    render: ({ view, register, ...props }) => (
      <TerminalView
        {...props}
        id={view.terminalId}
        register={(terminal) =>
          register(terminal && { focus: terminal.focus, terminal })
        }
      />
    ),
  },
};

export function renderView(
  view: View,
  terminals: TerminalResource[],
  props: ViewProps,
) {
  if (view.kind === "picker") {
    return {
      title: "Open view",
      modal: true,
      content: <ViewPicker {...view} views={views} />,
    };
  }
  const definition = views[view.kind];
  const title = definition.label(view, terminals);
  const Component = definition.render;
  return {
    title,
    modal: false,
    content: <Component {...props} view={view} title={title} />,
  };
}
