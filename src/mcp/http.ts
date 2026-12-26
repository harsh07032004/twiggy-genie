import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { headerToken } from "@/server/http";
import { userForToken } from "@/services/auth";
import type { Ctx } from "@/services/context";
import { buildMcpServer } from "./server";

/** Browser-based clients such as MCP Inspector need CORS. Safe to allow: auth is a header, never a cookie. */
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID",
  "Access-Control-Expose-Headers": "Mcp-Session-Id, WWW-Authenticate",
};

const rpcError = (status: number, message: string, headers: Record<string, string> = {}) =>
  Response.json({ jsonrpc: "2.0", error: { code: -32001, message }, id: null }, { status, headers: { ...CORS, ...headers } });

/**
 * Stateless Streamable HTTP: every request carries its own token and gets its own server object.
 * All state is in the database, so a restart in the middle of a conversation loses nothing.
 */
export async function handleMcp(ctx: Ctx, request: Request): Promise<Response> {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

  const token = headerToken(request, "Bearer");
  const user = token ? await userForToken(ctx, token, "mcp") : null;
  if (!user) {
    return rpcError(401, "Missing, wrong or expired bearer token. See the README for how to get one.", { "WWW-Authenticate": 'Bearer realm="twiggy"' });
  }
  // GET opens a server-to-client stream and DELETE ends a session. A stateless server has neither.
  if (request.method !== "POST") return rpcError(405, "Use POST.", { Allow: "POST, OPTIONS" });

  const server = buildMcpServer(ctx, user.id);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  const response = await transport.handleRequest(request);
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(CORS)) headers.set(key, value);
  return new Response(response.body, { status: response.status, headers });
}
