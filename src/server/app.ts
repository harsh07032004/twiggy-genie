import type { Brain } from "@/agent/types";
import { DomainError } from "@/domain/errors";
import { handleMcp } from "@/mcp/http";
import type { Ctx } from "@/services/context";
import { currentUser, errorResponse } from "./http";
import { PRIVATE, PUBLIC } from "./routes";

type Route = { method: string; pattern: RegExp; access: "public" | "private"; key: string };

const ROUTES: Route[] = (["public", "private"] as const).flatMap((access) =>
  Object.keys(access === "public" ? PUBLIC : PRIVATE).map((key) => {
    const [method, path] = key.split(" ") as [string, string];
    return { method, pattern: new RegExp(`^${path.replace(":id", "(?<id>[\\w-]{1,80})")}$`), access, key };
  }),
);

/** The whole backend as one function: a request in, a response out. It runs the same in a Worker and in a test. */
export async function handle(ctx: Ctx, brain: Brain, request: Request): Promise<Response> {
  const url = new URL(request.url);
  try {
    if (url.pathname === "/mcp") return await handleMcp(ctx, request);

    const matching = ROUTES.filter((r) => r.pattern.test(url.pathname));
    const route = matching.find((r) => r.method === request.method);
    if (!route) {
      const [status, message] = matching.length ? [405, `Use ${matching.map((r) => r.method).join(" or ")}.`] : [404, "There is nothing at this address."];
      return Response.json({ error: { code: "NOT_FOUND", message } }, { status });
    }
    const call = { ctx, brain, request, id: route.pattern.exec(url.pathname)?.groups?.id ?? "", query: Object.fromEntries(url.searchParams) };
    let result: unknown;
    if (route.access === "public") {
      result = await PUBLIC[route.key]!(call);
    } else {
      const user = await currentUser(ctx, request);
      if (!user) throw new DomainError("UNAUTHENTICATED", "Log in first, or send a bearer token.");
      result = await PRIVATE[route.key]!({ ...call, user });
    }
    return result instanceof Response ? result : Response.json(result);
  } catch (error) {
    return errorResponse(error);
  }
}
