import { FilterableDialog, PickerItem } from "./filterable-dialog.js";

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
            <PickerItem
              onClick={() => {
                close();
                command.run();
              }}
              key={command.id}
            >
              <span>{command.label}</span>
              {command.key && <kbd>Ctrl-g {command.key}</kbd>}
            </PickerItem>
          ))
      }
    </FilterableDialog>
  );
}
