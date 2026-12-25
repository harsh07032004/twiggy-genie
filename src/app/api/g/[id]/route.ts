import { guestRoute } from "@/lib/http";
import { guestView, peekGroup } from "@/services/group";

/** Before joining: who is hosting. After joining: the shared cart. */
export const GET = guestRoute(async (ctx, groupId, token) => (token ? guestView(ctx, groupId, token) : peekGroup(ctx, groupId)));
