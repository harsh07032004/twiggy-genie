import type { City } from "@/domain/geo";
import { CITIES } from "@/domain/geo";
import { type Ctx, hourInIndia, loadUser } from "./context";
import type { Craving } from "@/agent/reading";
import { searchRestaurants, tasteOf } from "./search";

type Weather = { temp: number; rain: boolean } | null;

const FRESH_FOR = 30 * 60 * 1000;
const lastSeen = new Map<City, { at: number; weather: Promise<Weather> }>();

function weatherIn(city: City): Promise<Weather> {
  const known = lastSeen.get(city);
  if (known && Date.now() - known.at < FRESH_FOR) return known.weather;
  const weather = askWeather(city);
  lastSeen.set(city, { at: Date.now(), weather });
  return weather;
}

/** Only the city centre is sent, never the user's address. If the service is slow or down, we go without. */
async function askWeather(city: City): Promise<Weather> {
  const { lat, lng } = CITIES[city];
  try {
    const response = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,precipitation`, {
      signal: AbortSignal.timeout(1500),
    });
    if (!response.ok) return null;
    const { current } = (await response.json()) as { current: { temperature_2m: number; precipitation: number } };
    return { temp: current.temperature_2m, rain: current.precipitation > 0 };
  } catch {
    return null;
  }
}

/** Which of these can somebody nearby really cook for this user, today and within budget? */
export async function cravingsServed(ctx: Ctx, userId: string): Promise<Craving[]> {
  const served: Craving[] = [];
  for (const craving of ["spicy", "light", "sweet", "filling"] as const) {
    if ((await searchRestaurants(ctx, userId, { query: craving, limit: 1 })).exact_match) served.push(craving);
  }
  return served;
}

/**
 * Opening ideas for the chat, from the hour, the weather and what this user usually orders. Each one is searched
 * before it is shown: nobody should tap our own suggestion and hear that no restaurant makes it.
 */
export async function suggestionsFor(ctx: Ctx, userId: string) {
  const [user, taste] = await Promise.all([loadUser(ctx, userId), tasteOf(ctx, userId)]);
  const weather = await weatherIn(user.city as City);
  const hour = hourInIndia(ctx.now());
  const ideas: string[] = [];
  if (taste.size) ideas.push("My usual, please");
  if (weather?.rain) ideas.push("Something hot and spicy for a rainy day");
  else if (weather && weather.temp >= 32) ideas.push("Something light, it's hot outside");
  ideas.push(
    ...(hour >= 5 && hour < 11 ? ["A light breakfast in 30 minutes"]
      : hour >= 11 && hour < 16 ? ["A filling lunch under ₹300"]
      : hour >= 16 && hour < 19 ? ["Street food snacks under ₹150"]
      : ["Dinner under ₹350 that arrives in 40 minutes"]),
    "Kuch teekha ₹250 ke andar", "Something sweet under ₹150", "Pani puri and biryani", "Something light under ₹250", "Whatever gets here fastest", "Masala dosa and idli",
  );
  const good: string[] = [];
  for (const idea of ideas) {
    if (good.length === 4) break;
    const wishes = idea.includes(" and ") && !idea.startsWith("Something") ? idea.split(" and ") : [idea];
    const found = [];
    for (const query of wishes) found.push((await searchRestaurants(ctx, userId, { query, limit: 1 })).exact_match);
    if (found.every(Boolean)) good.push(idea);
  }
  return {
    ideas: good,
    moment: { city: user.city, hour, weather: weather && { temp: Math.round(weather.temp), rain: weather.rain } },
  };
}
