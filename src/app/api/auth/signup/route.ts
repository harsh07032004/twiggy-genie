import { signupInput } from "@/contracts";
import { publicRoute, readJson, setSessionCookie } from "@/lib/http";
import { issueToken, profileView, signUp } from "@/services/auth";

export const POST = publicRoute(async (ctx, request) => {
  const user = await signUp(ctx, await readJson(request, signupInput));
  const { token, expiresAt } = await issueToken(ctx, user.id, "session", "web");
  await setSessionCookie(token, expiresAt);
  return Response.json({ profile: profileView(user) }, { status: 201 });
});
