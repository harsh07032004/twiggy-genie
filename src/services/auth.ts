import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { and, count, eq, gt } from "drizzle-orm";
import type { z } from "zod";
import type { evalProfileInput, loginInput, profileInput, signupInput } from "@/contracts";
import { authTokens, loginFailures, type UserRow, users } from "@/db/schema";
import { parseAllergens, parseDiet } from "@/domain/diet";
import { DomainError } from "@/domain/errors";
import { CITIES, distanceKm, parseCity } from "@/domain/geo";
import type { Ctx } from "./context";

const scryptAsync = promisify(scrypt) as (password: string, salt: Buffer, length: number) => Promise<Buffer>;
const DAY = 24 * 60 * 60 * 1000;
const LIFETIME = { session: 14 * DAY, mcp: 60 * DAY } as const;
const MAX_FAILED_LOGINS = 10;
const FAILURE_WINDOW = 15 * 60 * 1000;
const MAX_EVAL_USERS_PER_MINUTE = 120;

export type TokenKind = keyof typeof LIFETIME;

async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString("base64url")}$${(await scryptAsync(password.normalize("NFKC"), salt, 32)).toString("base64url")}`;
}

async function passwordMatches(password: string, stored: string): Promise<boolean> {
  const [, salt, hash] = stored.split("$");
  const actual = await scryptAsync(password.normalize("NFKC"), Buffer.from(salt!, "base64url"), 32);
  return timingSafeEqual(actual, Buffer.from(hash!, "base64url"));
}
/** Compared against when the email is unknown, so both cases take the same time. */
const DECOY = `scrypt$${Buffer.alloc(16).toString("base64url")}$${Buffer.alloc(32).toString("base64url")}`;

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** The raw token is returned once and never stored. */
export async function issueToken(ctx: Ctx, userId: string, kind: TokenKind, label: string): Promise<{ token: string; expiresAt: Date }> {
  const token = `twg_${kind}_${randomBytes(32).toString("base64url")}`;
  const expiresAt = new Date(ctx.now().getTime() + LIFETIME[kind]);
  await ctx.db.insert(authTokens).values({ tokenHash: hashToken(token), userId, kind, label, expiresAt });
  return { token, expiresAt };
}

export async function userForToken(ctx: Ctx, token: string, kind: TokenKind): Promise<UserRow | null> {
  if (!token.startsWith(`twg_${kind}_`)) return null;
  const [row] = await ctx.db
    .select({ user: users })
    .from(authTokens)
    .innerJoin(users, eq(users.id, authTokens.userId))
    .where(and(eq(authTokens.tokenHash, hashToken(token)), eq(authTokens.kind, kind), gt(authTokens.expiresAt, ctx.now())));
  return row?.user ?? null;
}

export async function revokeToken(ctx: Ctx, token: string): Promise<void> {
  await ctx.db.delete(authTokens).where(eq(authTokens.tokenHash, hashToken(token)));
}

function profileColumns(input: z.infer<typeof profileInput>) {
  const city = parseCity(input.city);
  const centre = CITIES[city];
  const pin = input.lat !== undefined && input.lng !== undefined ? { lat: input.lat, lng: input.lng } : centre;
  if (distanceKm(pin, centre) > 40) throw new DomainError("INVALID_INPUT", `That location is too far from ${city}.`);
  return {
    name: input.name, diet: parseDiet(input.diet), allergens: parseAllergens(input.allergens), budget: input.budget,
    addressLine: input.address_line, city, lat: pin.lat, lng: pin.lng,
  };
}

export async function signUp(ctx: Ctx, input: z.infer<typeof signupInput>): Promise<UserRow> {
  const [user] = await ctx.db
    .insert(users)
    .values({ id: randomUUID(), email: input.email, passwordHash: await hashPassword(input.password), ...profileColumns(input) })
    .onConflictDoNothing()
    .returning();
  if (!user) throw new DomainError("EMAIL_TAKEN", "An account with this email already exists. Log in instead.");
  return user;
}

export async function logIn(ctx: Ctx, input: z.infer<typeof loginInput>): Promise<UserRow> {
  const since = new Date(ctx.now().getTime() - FAILURE_WINDOW);
  const [failures] = await ctx.db
    .select({ n: count() })
    .from(loginFailures)
    .where(and(eq(loginFailures.email, input.email), gt(loginFailures.createdAt, since)));
  if (failures!.n >= MAX_FAILED_LOGINS) throw new DomainError("RATE_LIMITED", "Too many failed logins. Try again in 15 minutes.");

  const [user] = await ctx.db.select().from(users).where(eq(users.email, input.email));
  const ok = await passwordMatches(input.password, user?.passwordHash ?? DECOY);
  if (!user?.passwordHash || !ok) {
    await ctx.db.insert(loginFailures).values({ id: randomUUID(), email: input.email, createdAt: ctx.now() });
    throw new DomainError("UNAUTHENTICATED", "Wrong email or password.");
  }
  return user;
}

export async function updateProfile(ctx: Ctx, userId: string, input: z.infer<typeof profileInput>): Promise<UserRow> {
  const [user] = await ctx.db.update(users).set(profileColumns(input)).where(eq(users.id, userId)).returning();
  return user!;
}

export function profileView(user: UserRow) {
  return {
    email: user.email, name: user.name, diet: user.diet, allergens: user.allergens, budget: user.budget,
    address_line: user.addressLine, city: user.city, lat: user.lat, lng: user.lng, is_guest: user.isEval,
  };
}

/** For the contest's automated tests and the "no sign-up" demo: a fresh, isolated user for each call. */
export async function createEvalUser(ctx: Ctx, input: z.infer<typeof evalProfileInput>, name = "Eval user"): Promise<{ token: string; user: UserRow }> {
  const [recent] = await ctx.db
    .select({ n: count() })
    .from(users)
    .where(and(eq(users.isEval, true), gt(users.createdAt, new Date(ctx.now().getTime() - 60_000))));
  if (recent!.n >= MAX_EVAL_USERS_PER_MINUTE) throw new DomainError("RATE_LIMITED", "Too many test users this minute. Wait a moment and retry.");

  const city = parseCity(input.city);
  const id = randomUUID();
  const [user] = await ctx.db
    .insert(users)
    .values({
      id, email: `${id}@eval.invalid`, name, passwordHash: null, diet: parseDiet(input.diet), allergens: parseAllergens(input.allergens),
      budget: input.budget, addressLine: "City centre", city, ...CITIES[city], isEval: true, createdAt: ctx.now(),
    })
    .returning();
  const { token } = await issueToken(ctx, id, "mcp", "eval");
  return { token, user: user! };
}

/** Deliberately public: these are the test logins in the README, with nothing private behind them. */
const DEMO_PASSWORD = "order-with-genie";
const DEMO_ACCOUNTS = [
  { email: "asha@demo.twiggy.example", name: "Asha", diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500, address_line: "12 Church Street" },
  { email: "kabir@demo.twiggy.example", name: "Kabir", diet: "nonveg", allergens: ["shellfish"], city: "Chennai", budget: null, address_line: "4 Beach Road" },
];

export async function createDemoAccounts(ctx: Ctx): Promise<void> {
  for (const account of DEMO_ACCOUNTS) {
    const [existing] = await ctx.db.select({ id: users.id }).from(users).where(eq(users.email, account.email));
    if (!existing) await signUp(ctx, { ...account, password: DEMO_PASSWORD });
  }
}
