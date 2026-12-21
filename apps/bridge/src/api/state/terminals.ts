export interface TerminalState {
  readonly controllers: Map<string, () => void>;
  readonly deleting: Set<string>;
  deletingSession: boolean;
}

export function createTerminalState(): TerminalState {
  return {
    controllers: new Map(),
    deleting: new Set(),
    deletingSession: false,
  };
}
