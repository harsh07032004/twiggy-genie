import { profileInput } from "@/contracts";
import { readJson, userRoute } from "@/lib/http";
import { profileView, updateProfile } from "@/services/auth";

export const GET = userRoute(async (_ctx, user) => ({ profile: profileView(user) }));
export const PUT = userRoute(async (ctx, user, request) => ({
  profile: profileView(await updateProfile(ctx, user.id, await readJson(request, profileInput))),
}));
