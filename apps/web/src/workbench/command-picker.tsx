import { FilterableDialog } from "./filterable-dialog.js";
import styles from "./workbench.module.css";

export interface Command {
  id: string;
  label: string;
  key: string;
  run: () => void;
}

export function CommandPicker({
  commands,
  close,
  notice,
}: {
  commands: Command[];
  close: () => void;
  notice: string;
}) {
  return (
    <FilterableDialog title="Workbench commands" close={close} notice={notice}>
      {(query) =>
        commands
          .filter((c) => c.label.toLowerCase().includes(query))
          .map((command) => (
            <button
              class={styles.commandItem}
              onClick={() => {
                close();
                command.run();
              }}
              key={command.id}
            >
              <span>{command.label}</span>
              {command.key && <kbd>Ctrl-g {command.key}</kbd>}
            </button>
          ))
      }
    </FilterableDialog>
  );
}
