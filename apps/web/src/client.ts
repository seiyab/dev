import { hc, parseResponse, type ClientResponse } from "hono/client";
import type { Api } from "../../bridge/src/api/rpc.js";

export class AuthenticationError extends Error {
  constructor() {
    super("Authentication expired");
  }
}

const methods = ["$get", "$post", "$put", "$patch", "$delete"] as const;

type ParsedClient<T> = {
  [K in keyof T]: K extends (typeof methods)[number]
    ? T[K] extends (
        ...args: infer A
      ) => Promise<infer R extends ClientResponse<unknown>>
      ? (...args: A) => ReturnType<typeof parseResponse<R>>
      : never
    : K extends `$${string}`
      ? T[K]
      : ParsedClient<T[K]>;
};

// Hono builds callable proxies for intermediate paths too. Only HTTP
// methods produce responses. Leave helpers like $url and $path untouched.
function parsedClient<T extends object>(rpc: T): ParsedClient<T> {
  const cache = new Map<string, unknown>();
  return new Proxy(rpc, {
    get(target, key) {
      if (typeof key !== "string" || key === "then")
        return Reflect.get(target, key);
      if (!cache.has(key)) {
        const value: unknown = Reflect.get(target, key);
        if (typeof value !== "function") return value;
        const member = methods.some((method) => method === key)
          ? (...args: unknown[]) => parseResponse(value(...args))
          : key.startsWith("$")
            ? value
            : parsedClient(value);
        cache.set(key, member);
      }
      return cache.get(key);
    },
  }) as ParsedClient<T>;
}

export async function checkedFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
) {
  const response = await fetch(input, init);
  if (response.status === 401) throw new AuthenticationError();
  if (!response.ok) throw new Error(await response.text());
  return response;
}

export const client = parsedClient(hc<Api>("/", { fetch: checkedFetch })).api;
