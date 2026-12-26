import { DurableObject } from "cloudflare:workers";
import { brainFrom } from "@/agent/brain";
import type { Brain } from "@/agent/types";
import { openStore } from "@/db/client";
import { cloudflareEngine } from "@/db/cloudflare";
import { createDemoAccounts } from "@/services/auth";
import type { Ctx } from "@/services/context";
import { handle } from "@/server/app";

/**
 * THE SHOP: one Durable Object that holds the database and runs all the backend code next to it.
 * One object means one writer, so two orders can never race each other for the same confirmation.
 */
export class Shop extends DurableObject<Env> {
  private ready: Promise<{ ctx: Ctx; brain: Brain }>;

  constructor(state: DurableObjectState, env: Env) {
    super(state, env);
    this.ready = state.blockConcurrencyWhile(async () => {
      const ctx: Ctx = { ...(await openStore(cloudflareEngine(state.storage))), now: () => new Date() };
      await createDemoAccounts(ctx);
      return { ctx, brain: brainFrom(env) };
    });
  }

  override async fetch(request: Request): Promise<Response> {
    const { ctx, brain } = await this.ready;
    return handle(ctx, brain, request);
  }
}

/** The Worker only passes API and MCP calls to the shop. Every other address is a static file. */
export default {
  fetch(request, env) {
    return env.SHOP.get(env.SHOP.idFromName("main"), { locationHint: "apac" }).fetch(request);
  },
} satisfies ExportedHandler<Env>;
