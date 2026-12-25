import { userRoute } from "@/lib/http";
import { issueToken } from "@/services/auth";

/** A bearer token for connecting Claude, Cursor or MCP Inspector to your own account. Shown once. */
export const POST = userRoute(async (ctx, user) => {
  const { token, expiresAt } = await issueToken(ctx, user.id, "mcp", "personal");
  return { token, expires_at: expiresAt.toISOString() };
});
