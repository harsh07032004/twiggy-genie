import { userRoute } from "@/lib/http";
import { clearCart, viewCart } from "@/services/cart";

export const GET = userRoute(async (ctx, user) => viewCart(ctx, user.id));
export const DELETE = userRoute(async (ctx, user) => clearCart(ctx, user.id));
