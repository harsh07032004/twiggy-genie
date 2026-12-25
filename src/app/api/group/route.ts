import { userRoute } from "@/lib/http";
import { endGroup, groupOf, startGroup } from "@/services/group";

export const GET = userRoute(async (ctx, user) => ({ group: await groupOf(ctx, user.id) }));
export const POST = userRoute(async (ctx, user) => ({ group: await startGroup(ctx, user.id) }));
export const DELETE = userRoute(async (ctx, user) => {
  await endGroup(ctx, user.id);
  return { group: null };
});
