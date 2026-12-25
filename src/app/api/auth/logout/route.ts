import { cookies } from "next/headers";
import { publicRoute, SESSION_COOKIE } from "@/lib/http";
import { revokeToken } from "@/services/auth";

export const POST = publicRoute(async (ctx) => {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await revokeToken(ctx, token);
  jar.delete(SESSION_COOKIE);
  return { ok: true };
});
