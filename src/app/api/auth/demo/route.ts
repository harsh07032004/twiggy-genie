import { evalProfileInput } from "@/contracts";
import { publicRoute, readJson, setSessionCookie } from "@/lib/http";
import { createEvalUser, issueToken } from "@/services/auth";

/** "Start ordering" without signing up: a fresh throwaway user with the profile from the landing page. */
export const POST = publicRoute(async (ctx, request) => {
  const { user } = await createEvalUser(ctx, await readJson(request, evalProfileInput), "Your friend");
  const { token, expiresAt } = await issueToken(ctx, user.id, "session", "demo");
  await setSessionCookie(token, expiresAt);
  return { ok: true };
});
