import { userRoute } from "@/lib/http";
import { suggestionsFor } from "@/services/suggestions";

export const GET = userRoute(async (ctx, user) => suggestionsFor(ctx, user.id));
