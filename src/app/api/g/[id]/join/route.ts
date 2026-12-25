import { joinInput } from "@/contracts";
import { guestRoute, readJson } from "@/lib/http";
import { joinGroup } from "@/services/group";

export const POST = guestRoute(async (ctx, groupId, _token, request) => joinGroup(ctx, groupId, await readJson(request, joinInput)));
