import { evalProfileInput } from "@/contracts";
import { publicRoute, readJson } from "@/lib/http";
import { createEvalUser } from "@/services/auth";

/** Required by the contest: creates a fresh user with this profile and returns their MCP bearer token. */
export const POST = publicRoute(async (ctx, request) => {
  const { token } = await createEvalUser(ctx, await readJson(request, evalProfileInput));
  return { token };
});
