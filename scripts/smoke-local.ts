/** Starts a local Worker with an empty database, runs the smoke test against it, and stops it again. */
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "vite";
import { unstable_startWorker as startWorker } from "wrangler";

await build({ logLevel: "warn" });
const worker = await startWorker({ config: "wrangler.local.jsonc", dev: { server: { port: 8788 }, persist: mkdtempSync(join(tmpdir(), "twiggy-")), logLevel: "warn" } });
await worker.ready;
const smoke = spawn(process.execPath, ["--import", "tsx", "scripts/smoke.ts", "http://localhost:8788"], { stdio: "inherit" });
const code = await new Promise<number>((done) => smoke.on("exit", (c) => done(c ?? 1)));
await worker.dispose();
process.exit(code);
