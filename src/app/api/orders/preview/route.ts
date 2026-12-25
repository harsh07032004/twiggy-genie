import { userRoute } from "@/lib/http";
import { previewOrder } from "@/services/orders";

export const POST = userRoute(async (ctx, user) => previewOrder(ctx, user.id));
