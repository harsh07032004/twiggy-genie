import { userRoute } from "@/lib/http";
import { trackOrder } from "@/services/orders";

export const GET = userRoute(async (ctx, user, _request, { id }) => trackOrder(ctx, user.id, id));
