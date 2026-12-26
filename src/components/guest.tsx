import { type FormEvent, useCallback, useEffect, useState } from "react";
import type { Allergen, Diet } from "@/domain/diet";
import { api, rupees, type SearchResult } from "./api";
import { Logo, Spice, VegMark } from "./bits";
import { AllergenPicker, DietSelect } from "./profile-fields";

type View = {
  host: string; you: { name: string }; restaurant: { name: string } | null; total: number;
  items: { dish_id: string; name: string; quantity: number; line_total: number }[];
  guests: { name: string; added: { name: string; quantity: number }[] }[];
};
type Dishes = SearchResult["restaurants"][number]["dishes"];

export function GuestPage({ groupId }: { groupId: string }) {
  const key = `twiggy-guest-${groupId}`;
  const [token, setToken] = useState<string | null>(null);
  const [host, setHost] = useState("");
  const [view, setView] = useState<View | null>(null);
  const [diet, setDiet] = useState<Diet>("nonveg");
  const [allergens, setAllergens] = useState<Allergen[]>([]);
  const [found, setFound] = useState<{ restaurants: { name: string; dishes: Dishes }[]; notes: string[] } | null>(null);
  const [error, setError] = useState("");
  const auth = useCallback((t: string) => ({ Authorization: `Guest ${t}` }), []);
  const fail = (e: Error) => setError(e.message);

  const load = useCallback((t: string) => api<View>(`/api/g/${groupId}`, { headers: auth(t) }).then(setView, fail), [groupId, auth]);
  useEffect(() => {
    const saved = sessionStorage.getItem(key);
    if (saved) setToken(saved);
    else api<{ host: string }>(`/api/g/${groupId}`).then((r) => setHost(r.host), fail);
  }, [groupId, key]);
  useEffect(() => {
    if (!token) return;
    void load(token);
    const timer = setInterval(() => !document.hidden && load(token), 4000);
    return () => clearInterval(timer);
  }, [token, load]);

  async function join(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    try {
      const { guest_token } = await api<{ guest_token: string }>(`/api/g/${groupId}/join`, { body: { name: new FormData(event.currentTarget).get("name"), diet, allergens } });
      sessionStorage.setItem(key, guest_token);
      setToken(guest_token);
    } catch (e) {
      fail(e as Error);
    }
  }
  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const query = String(new FormData(event.currentTarget).get("query"));
    api<NonNullable<typeof found>>(`/api/g/${groupId}/search?query=${encodeURIComponent(query)}`, { headers: auth(token!) }).then(setFound, fail);
  }
  function add(dish_id: string) {
    setError("");
    api<View>(`/api/g/${groupId}/items`, { body: { dish_id }, headers: auth(token!) }).then((v) => {
      setView(v);
      // One restaurant per order, so other restaurants' dishes can't be added any more.
      setFound((f) => f && { ...f, restaurants: f.restaurants.filter((r) => r.name === v.restaurant?.name) });
    }, fail);
  }

  return (
    <main className="guest">
      <Logo />
      {error && <p className="error" role="alert">{error}</p>}
      {!token ? (
        host && (
          <form className="fields" onSubmit={join}>
            <h1>{host} is ordering food. Join in?</h1>
            <label>Your name<input name="name" required maxLength={40} autoComplete="given-name" /></label>
            <label>I eat<DietSelect value={diet} onChange={setDiet} /></label>
            <div className="wide"><span>I&apos;m allergic to</span><AllergenPicker value={allergens} onChange={setAllergens} /></div>
            <div className="wide actions"><button className="primary">Join the order</button></div>
          </form>
        )
      ) : (
        view && (
          <>
            <h1>{view.restaurant ? `Pick something from ${view.restaurant.name}` : "What would you like?"}</h1>
            <form className="searchrow" onSubmit={search}>
              <input name="query" placeholder={view.restaurant ? "Leave empty to see everything" : "Biryani, something light, a dessert"} aria-label="Search dishes" />
              <button className="primary">Find dishes</button>
            </form>
            {found && found.restaurants.length === 0 && <p>Nothing here suits everyone&apos;s diet and allergies. Try another dish.</p>}
            {found?.restaurants.map((r) => (
              <section key={r.name}>
                <h2>{r.name}</h2>
                <ul className="options">
                  {r.dishes.map((d) => (
                    <li key={d.dish_id}>
                      <button type="button" onClick={() => add(d.dish_id)}>
                        <span><VegMark type={d.veg_type} /> <b>{d.name}</b></span>
                        <span className="row"><b>{rupees(d.price)}</b><Spice level={d.spice_level} /><span>Add</span></span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
            <section className="ticket" aria-label="Shared ticket">
              <h2>{view.items.length ? `${view.host}'s order` : "The ticket is blank"}</h2>
              <ul>{view.items.map((i) => <li key={i.dish_id}><span className="dish">{i.quantity} × {i.name}</span><span className="price">{rupees(i.line_total)}</span></li>)}</ul>
              <dl><div className="total"><dt>Total</dt><dd>{rupees(view.total)}</dd></div></dl>
              <p className="stamp">Only {view.host === "Your friend" ? "your friend" : view.host} can place the order</p>
            </section>
          </>
        )
      )}
    </main>
  );
}
