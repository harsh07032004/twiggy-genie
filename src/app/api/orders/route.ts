import { placeInput } from "@/contracts";
import { readJson, userRoute } from "@/lib/http";
import { listOrders, placeOrder } from "@/services/orders";

export const GET = userRoute(async (ctx, user) => ({ orders: await listOrders(ctx, user.id) }));
export const POST = userRoute(async (ctx, user, request) => {
  const result = await placeOrder(ctx, user.id, (await readJson(request, placeInput)).confirmation_id);
  return Response.json(result, { status: result.status === "ORDER_PLACED" ? 201 : 202 });
});
