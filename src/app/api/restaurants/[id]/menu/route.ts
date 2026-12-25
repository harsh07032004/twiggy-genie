import { userRoute } from "@/lib/http";
import { getMenu } from "@/services/search";

export const GET = userRoute(async (ctx, user, _request, { id }) => getMenu(ctx, user.id, id!));
