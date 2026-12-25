import type { TerminalResource, ViewSpec } from "@workbench/protocol";
import { TerminalView, type TerminalHandle } from "#src/terminal-view.js";

export interface ViewHandle {
  focus: () => void;
  terminal?: TerminalHandle;
}

interface ViewProps {
  view: ViewSpec;
  active: boolean;
  onFocus: () => void;
  onClose: () => void;
  onAuthRequired: () => void;
  register: (handle: ViewHandle | null) => void;
  title: string;
}

interface ViewDefinition {
  title: string;
  key: string;
  label: (view: ViewSpec, terminals: TerminalResource[]) => string;
  render: (props: ViewProps) => preact.JSX.Element;
}

export const views: Record<ViewSpec["kind"], ViewDefinition> = {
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
