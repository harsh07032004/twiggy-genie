import type { City } from "@/domain/geo";
import { CITIES } from "@/domain/geo";
import { type Ctx, hourInIndia, loadUser } from "./context";
import { tasteOf } from "./search";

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

/** Opening ideas for the chat, from the hour, the weather and what this user usually orders. */
export async function suggestionsFor(ctx: Ctx, userId: string) {
  const [user, taste] = await Promise.all([loadUser(ctx, userId), tasteOf(ctx, userId)]);
  const weather = await weatherIn(user.city as City);
  const hour = hourInIndia(ctx.now());
  const ideas: string[] = [];
  if (taste.size) ideas.push("My usual, please");
  if (weather?.rain) ideas.push("Something hot and spicy for a rainy day");
  else if (weather && weather.temp >= 32) ideas.push("Something light, it's hot outside");
  ideas.push(
    hour >= 5 && hour < 11 ? "A light breakfast in 30 minutes"
    : hour < 16 && hour >= 11 ? "A filling lunch under ₹300"
    : hour < 19 && hour >= 16 ? "Street food snacks under ₹150"
    : "Dinner under ₹350 that arrives in 40 minutes",
    "Kuch teekha ₹250 ke andar",
    "Something sweet under ₹150",
  );
  return {
    ideas: ideas.slice(0, 4),
    moment: { city: user.city, hour, weather: weather && { temp: Math.round(weather.temp), rain: weather.rain } },
  };
}
