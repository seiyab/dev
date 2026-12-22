export interface AuthState {
  readonly accessKey: string;
  readonly sessions: Map<string, number>;
  readonly sessionTtl: number;
  loginAttempts: number[];
}

export function createAuthState(accessKey: string): AuthState {
  return {
    accessKey,
    sessions: new Map(),
    sessionTtl: 12 * 60 * 60 * 1000,
    loginAttempts: [],
  };
}
