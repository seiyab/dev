import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { startGitBroker, type BrokerConfig } from "./server.js";

const file = process.argv[2];
if (!file)
  throw new Error(
    "Usage: node apps/git-broker/dist/index.js /absolute/path/to/config.json",
  );
// The provisioner atomically installs the policy after the key and capability.
async function loadPolicy(path: string, wait: boolean): Promise<BrokerConfig> {
  let announced = false;
  for (;;) {
    try {
      return JSON.parse(readFileSync(path, "utf8")) as BrokerConfig;
    } catch (error) {
      if (!wait || (error as NodeJS.ErrnoException).code !== "ENOENT")
        throw error;
      if (!announced) {
        console.log(
          "GitHub publishing unavailable. Waiting for broker provisioning.",
        );
        announced = true;
      }
      await delay(1000);
    }
  }
}

const broker = await startGitBroker(
  await loadPolicy(file, process.argv[3] === "--wait-for-policy"),
);
console.log(`Git publishing broker listening at ${broker.url}`);
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void broker.close();
  });
}
