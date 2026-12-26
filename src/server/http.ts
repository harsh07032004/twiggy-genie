import { z } from "zod";
import type { UserRow } from "@/db/schema";
import { DomainError } from "@/domain/errors";
import { userForToken } from "@/services/auth";
import type { Ctx } from "@/services/context";

const SESSION_COOKIE = "twiggy_session";

/** Scripts and AI assistants send `Bearer`. Guests of a group order, who have no account, send `Guest`. */
export function headerToken(request: Request, scheme: "Bearer" | "Guest"): string | null {
  return new RegExp(`^${scheme}\\s+(\\S+)$`, "i").exec(request.headers.get("authorization") ?? "")?.[1] ?? null;
}

export function sessionToken(request: Request): string | null {
  const pairs = (request.headers.get("cookie") ?? "").split(";").map((c) => c.trim().split("="));
  return pairs.find(([name]) => name === SESSION_COOKIE)?.[1] || null;
}

/** The web app's login: an httpOnly cookie, so page scripts can never read the token. */
export function withSession(request: Request, response: Response, session: { token: string; expiresAt: Date } | null, { forget = false } = {}): Response {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  const value = session ? `${session.token}${forget ? "" : `; Expires=${session.expiresAt.toUTCString()}`}` : "; Max-Age=0";
  response.headers.append("Set-Cookie", `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax${secure}`);
  return response;
}

export async function currentUser(ctx: Ctx, request: Request): Promise<UserRow | null> {
  const bearer = headerToken(request, "Bearer");
  if (bearer) return userForToken(ctx, bearer, "mcp");
  const session = sessionToken(request);
  return session ? userForToken(ctx, session, "session") : null;
}

export async function readJson<T extends z.ZodType>(request: Request, schema: T): Promise<z.output<T>> {
  // Browsers can't send JSON across sites without a CORS check, so this also blocks forged form posts.
  if (!request.headers.get("content-type")?.includes("application/json")) {
    throw new DomainError("INVALID_INPUT", "Send JSON with Content-Type: application/json.");
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new DomainError("INVALID_INPUT", "The request body is not valid JSON.");
  }
  return schema.parse(body);
}

export function errorResponse(error: unknown): Response {
  if (error instanceof DomainError) {
    return Response.json({ error: { code: error.code, message: error.message, ...error.details } }, { status: error.status });
  }
  if (error instanceof z.ZodError) {
    return Response.json({ error: { code: "INVALID_INPUT", message: z.prettifyError(error) } }, { status: 400 });
  }
  console.error(error);
  return Response.json({ error: { code: "INTERNAL", message: "Something went wrong on our side." } }, { status: 500 });
}
