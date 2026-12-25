import { loginInput } from "@/contracts";
import { publicRoute, readJson, setSessionCookie } from "@/lib/http";
import { issueToken, logIn, profileView } from "@/services/auth";

export const POST = publicRoute(async (ctx, request) => {
  const user = await logIn(ctx, await readJson(request, loginInput));
  const { token, expiresAt } = await issueToken(ctx, user.id, "session", "web");
  await setSessionCookie(token, expiresAt);
  return { profile: profileView(user) };
});
