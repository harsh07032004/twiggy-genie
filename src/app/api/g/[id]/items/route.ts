import { addInput } from "@/contracts";
import { guestRoute, readJson } from "@/lib/http";
import { guestAdd } from "@/services/group";

export const POST = guestRoute(async (ctx, groupId, token, request) => guestAdd(ctx, groupId, token ?? "", await readJson(request, addInput)));
