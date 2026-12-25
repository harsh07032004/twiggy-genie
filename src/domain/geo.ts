import { DomainError } from "./errors";

export const CITIES = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
  Pune: { lat: 18.5204, lng: 73.8567 },
} as const;
export type City = keyof typeof CITIES;

const CITY_ALIASES: Record<string, City> = {
  bengaluru: "Bengaluru", bangalore: "Bengaluru", blr: "Bengaluru",
  mumbai: "Mumbai", bombay: "Mumbai",
  delhi: "Delhi", "new delhi": "Delhi",
  hyderabad: "Hyderabad", chennai: "Chennai", madras: "Chennai", pune: "Pune", poona: "Pune",
};

export function parseCity(value: string): City {
  const city = CITY_ALIASES[value.trim().toLowerCase()];
  if (!city) throw new DomainError("INVALID_INPUT", `Twiggy doesn't deliver in "${value}". Cities: ${Object.keys(CITIES).join(", ")}.`);
  return city;
}

export type Point = { lat: number; lng: number };

export function distanceKm(a: Point, b: Point): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/** Roads are longer than straight lines, and a delivery scooter averages about 25 km/h in the city. */
const ROAD_FACTOR = 1.3;
const SCOOTER_KMPH = 25;

export function travelMinutes(from: Point, to: Point): number {
  return Math.max(1, Math.ceil(((distanceKm(from, to) * ROAD_FACTOR) / SCOOTER_KMPH) * 60));
}

/** ETA = prep + travel. A kitchen cooks an order's dishes in parallel, so the slowest dish sets prep. */
export function etaMinutes(prepMinutes: readonly number[], travel: number): number {
  return Math.max(...prepMinutes) + travel;
}
