import { searchInput } from "@/contracts";
import { guestRoute } from "@/lib/http";
import { guestSearch } from "@/services/group";

export const GET = guestRoute(async (ctx, groupId, token, request) =>
  guestSearch(ctx, groupId, token ?? "", searchInput.pick({ query: true }).parse({ query: new URL(request.url).searchParams.get("query") ?? undefined })),
);
