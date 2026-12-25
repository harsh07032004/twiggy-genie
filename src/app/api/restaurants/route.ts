import { z } from "zod";
import { searchInput } from "@/contracts";
import { userRoute } from "@/lib/http";
import { searchRestaurants } from "@/services/search";

const number = z.coerce.number().optional();
const flag = z.enum(["true", "false"]).transform((v) => v === "true").optional();
/** Query strings are text, so numbers and flags are converted before the shared schema checks them. */
const fromQueryString = z
  .looseObject({ max_price: number, min_rating: number, max_eta_minutes: number, min_spice: number, max_spice: number, limit: number, veg_only: flag, include_closed: flag })
  .pipe(searchInput);

export const GET = userRoute(async (ctx, user, request) =>
  searchRestaurants(ctx, user.id, fromQueryString.parse(Object.fromEntries(new URL(request.url).searchParams))),
);
