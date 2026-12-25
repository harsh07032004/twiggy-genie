import { userRoute } from "@/lib/http";
import { cancelOrder } from "@/services/orders";

export const POST = userRoute(async (ctx, user, _request, { id }) => cancelOrder(ctx, user.id, id!));
