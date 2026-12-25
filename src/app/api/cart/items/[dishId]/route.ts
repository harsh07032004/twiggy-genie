import { updateInput } from "@/contracts";
import { readJson, userRoute } from "@/lib/http";
import { updateCartItem } from "@/services/cart";

const body = updateInput.pick({ quantity: true });

export const PATCH = userRoute(async (ctx, user, request, { dishId }) =>
  updateCartItem(ctx, user.id, { dish_id: dishId!, ...(await readJson(request, body)) }),
);
