import { cookies } from "next/headers";
import { z } from "zod";
import { getDb } from "@/db/client";
import type { UserRow } from "@/db/schema";
import { DomainError } from "@/domain/errors";
import { userForToken } from "@/services/auth";
import { bearerToken } from "./bearer";
import type { Ctx } from "@/services/context";

export const SESSION_COOKIE = "twiggy_session";

export async function getCtx(): Promise<Ctx> {
  return { db: await getDb(), now: () => new Date() };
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

/** Scripts send a bearer token; the web app uses its httpOnly session cookie. */
export async function currentUser(ctx: Ctx, request: Request): Promise<UserRow | null> {
  const bearer = bearerToken(request);
  if (bearer) return userForToken(ctx, bearer, "mcp");
  const session = (await cookies()).get(SESSION_COOKIE)?.value;
  return session ? userForToken(ctx, session, "session") : null;
}

/** For server components, which read the session cookie but have no Request. */
export async function sessionUser(ctx: Ctx): Promise<UserRow | null> {
  const session = (await cookies()).get(SESSION_COOKIE)?.value;
  return session ? userForToken(ctx, session, "session") : null;
}

type Params = Record<string, string>;
type RouteArgs = { params: Promise<Params> };

export function publicRoute(handler: (ctx: Ctx, request: Request) => Promise<unknown>) {
  return async (request: Request): Promise<Response> => {
    try {
      const result = await handler(await getCtx(), request);
      return result instanceof Response ? result : Response.json(result);
    } catch (error) {
      return errorResponse(error);
    }
  };
}

export function userRoute(handler: (ctx: Ctx, user: UserRow, request: Request, params: Params) => Promise<unknown>) {
  return async (request: Request, { params }: RouteArgs): Promise<Response> => {
    try {
      const ctx = await getCtx();
      const user = await currentUser(ctx, request);
      if (!user) throw new DomainError("UNAUTHENTICATED", "Log in first, or send a bearer token.");
      const result = await handler(ctx, user, request, await params);
      return result instanceof Response ? result : Response.json(result);
    } catch (error) {
      return errorResponse(error);
    }
  };
}

export async function setSessionCookie(token: string, expires: Date): Promise<void> {
  (await cookies()).set(SESSION_COOKIE, token, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", expires });
}

/** Guests of a group order have no account. Their token comes from joining, in its own auth scheme. */
export function guestRoute(handler: (ctx: Ctx, groupId: string, token: string | null, request: Request) => Promise<unknown>) {
  return async (request: Request, { params }: RouteArgs): Promise<Response> => {
    try {
      const token = /^Guest\s+(\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1] ?? null;
      return Response.json(await handler(await getCtx(), (await params).id!, token, request));
    } catch (error) {
      return errorResponse(error);
    }
  };
}
