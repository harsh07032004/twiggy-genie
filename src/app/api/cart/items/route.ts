import { addInput } from "@/contracts";
import { readJson, userRoute } from "@/lib/http";
import { addToCart } from "@/services/cart";

export const POST = userRoute(async (ctx, user, request) => addToCart(ctx, user.id, await readJson(request, addInput)));
