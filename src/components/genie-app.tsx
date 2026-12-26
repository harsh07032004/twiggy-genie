import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import type { GenieEvent } from "@/agent/types";
import type { View } from "@/scene/table";
import type { Allergen } from "@/domain/diet";
import { api, type Cart, type Group, type Order, type Preview, type Profile, rupees, type SearchResult, streamChat } from "./api";
import { Logo } from "./bits";
import { type Message, MessageView, dishesIn } from "./chat";
import { ConnectDialog, GroupDialog, ProfileDialog } from "./dialogs";
import { ticketPlate } from "@/scene/places";
import { TableView } from "./table-view";
import { CartTicket, OrderTicket } from "./ticket";
import { useVoice } from "./use-voice";

type Genie = Extract<Message, { role: "genie" }>;
export type Initial = { profile: Profile; cart: Cart; avoid: Allergen[]; messages: { role: "user" | "assistant"; content: string }[]; order: Order | null; group: Group };

const UPDATES: Record<string, (o: Order) => string> = {
  ACCEPTED: (o) => `${o.restaurant.name} accepted your order.`,
  PREPARING: () => "Your food is being cooked.",
  OUT_FOR_DELIVERY: (o) => `On the way. About ${o.minutes_left} minutes to go.`,
  DELIVERED: () => "Delivered. Enjoy your food!",
};

/** Looking down at the food, and across at the lid. */
const OPEN: View = { shiftX: 0, shiftY: 0.03, distance: 8.6, tilt: 0.9 };
const COVERED: View = { shiftX: 0, shiftY: 0.09, distance: 9.2, tilt: 0.5 };

export function GenieApp({ initial, onLeave }: { initial: Initial; onLeave: () => Promise<void> }) {
  const [profile, setProfile] = useState(initial.profile);
  const [cart, setCart] = useState(initial.cart);
  const [avoid, setAvoid] = useState(initial.avoid);
  const [order, setOrder] = useState(initial.order);
  const [group, setGroup] = useState(initial.group);
  const [messages, setMessages] = useState<Message[]>(() =>
    initial.messages.map((m, id) => (m.role === "user" ? { id, role: "user", text: m.content } : { id, role: "genie", text: m.content, steps: [], working: false })),
  );
  const lastId = useRef(initial.messages.length);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [ideas, setIdeas] = useState<string[]>([]);
  const [dialog, setDialog] = useState<"profile" | "connect" | "group" | null>(null);
  const [sheet, setSheet] = useState(false);
  const [outside, setOutside] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);

  const refreshCart = useCallback(() => api<Cart>("/api/cart").then(setCart, () => {}), []);

  const say = useCallback(async (text: string, shown = text) => {
    if (busy || !text.trim()) return;
    setBusy(true);
    setError("");
    setDraft("");
    const question: Message = { id: ++lastId.current, role: "user", text: shown };
    const id = ++lastId.current;
    const blank: Genie = { id, role: "genie", text: "", steps: [], working: true };
    setMessages((all) => [...all, question, blank]);
    const patch = (change: (m: Genie) => Genie) => setMessages((all) => all.map((m) => (m.id === id ? change(m as Genie) : m)));
    let spoken = "";

    const onEvent = (e: GenieEvent) => {
      if (e.type === "panel") {
        patch((m) => ({ ...m, panel: e.panel }));
      } else if (e.type === "choices") {
        patch((m) => ({ ...m, choices: e.choices }));
      } else if (e.type === "text") {
        spoken += e.delta;
        patch((m) => ({ ...m, text: m.text + e.delta }));
      } else if (e.type === "replace") {
        spoken = e.text;
        patch((m) => ({ ...m, text: e.text }));
      } else if (e.type === "tool_start") {
        // Words said before a tool call are a draft; the reply comes after the tools.
        spoken = "";
        patch((m) => ({ ...m, text: "", steps: [...m.steps, { id: e.id, name: e.name, args: e.args, state: "running", summary: "" }] }));
      } else if (e.type === "tool_end") {
        patch((m) => {
          const next: Genie = { ...m, steps: m.steps.map((s) => (s.id === e.id ? { ...s, state: e.ok ? "ok" : "refused", summary: e.summary, result: e.result, ms: e.ms } : s)) };
          if (!e.ok) return next;
          if (e.name === "search_restaurants") return { ...next, found: dishesIn(e.result as SearchResult) };
          if (e.name === "preview_order") return { ...next, preview: e.result as Preview };
          if (e.name === "place_order") return { ...next, again: (e.result as { status: string }).status === "SECOND_CONFIRMATION_REQUIRED" };
          return next;
        });
        if (!e.ok) return;
        if (["add_to_cart", "update_cart_item", "view_cart"].includes(e.name)) setCart(e.result as Cart);
        if (e.name === "place_order" && (e.result as { order: Order | null }).order) setOrder((e.result as { order: Order }).order);
        if (e.name === "cancel_order" || e.name === "track_order") setOrder(e.result as Order);
      } else if (e.type === "done") {
        setAvoid(e.avoid);
        patch((m) => ({ ...m, working: false, corrected: e.corrected, meta: `${e.spoken_by === "code" ? "Reply written by code from the shop's data" : `Reply worded by ${e.spoken_by} and checked by code`}. ${e.tool_calls} tool calls, ${(e.ms / 1000).toFixed(1)} s, ${(e.usage.input + e.usage.output).toLocaleString("en-IN")} tokens, $${e.usage.usd.toFixed(5)}.` }));
      } else {
        setError(e.message);
      }
    };
    try {
      await streamChat(text, onEvent);
    } catch (e) {
      setError((e as Error).message);
    }
    patch((m) => ({ ...m, working: false }));
    setMessages((all) => all.filter((m) => m.id !== id || (m as Genie).text || (m as Genie).steps.length));
    setBusy(false);
    void refreshCart();
    if (speaksRef.current && spoken) voice.speak(spoken);
    input.current?.focus({ preventScroll: true });
  }, [busy, refreshCart]);

  const voice = useVoice((text) => void say(text));
  const speaksRef = useRef(false);
  speaksRef.current = voice.speaks;

  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [messages, voice.heard]);

  useEffect(() => {
    api<{ ideas: string[] }>("/api/suggestions").then((r) => setIdeas(r.ideas), () => {});
  }, [profile, order?.order_id]);

  // Live tracking: the server pushes each status change, and it also appears in the chat.
  const orderId = order && order.status !== "DELIVERED" && order.status !== "CANCELLED" ? order.order_id : null;
  const seen = useRef(order?.status ?? "");
  useEffect(() => {
    if (!orderId) return;
    const source = new EventSource(`/api/orders/${orderId}/stream`);
    source.onmessage = (e) => {
      const { order: latest } = JSON.parse(e.data) as { order: Order };
      setOrder(latest);
      if (latest.status !== seen.current) {
        seen.current = latest.status;
        const words = UPDATES[latest.status]?.(latest);
        const update: Message = { id: ++lastId.current, role: "update", text: words ?? "" };
        if (words) setMessages((all) => [...all, update]);
      }
      if (latest.status === "DELIVERED" || latest.status === "CANCELLED") source.close();
    };
    return () => source.close();
  }, [orderId]);

  // Friends, or the user's own assistant somewhere else, may be adding dishes. Let them land on this plate too.
  const others = group !== null || outside;
  useEffect(() => {
    if (!others || busy) return;
    const timer = setInterval(() => {
      if (document.hidden) return;
      api<Initial>("/api/me").then((r) => {
        setCart(r.cart);
        setGroup(r.group);
        setOrder((mine) => (r.order && r.order.order_id !== mine?.order_id ? r.order : mine));
      }, () => {});
    }, 3000);
    return () => clearInterval(timer);
  }, [others, busy]);

  async function changeQuantity(dishId: string, quantity: number) {
    setBusy(true);
    setError("");
    try {
      setCart(await api<Cart>(`/api/cart/items/${dishId}`, { method: "PATCH", body: { quantity } }));
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  }
  async function newChat() {
    await api("/api/chat", { method: "DELETE" }).catch(() => {});
    setMessages([]);
    setAvoid([]);
    void refreshCart();
  }
  async function logout() {
    await api("/api/auth/logout", { method: "POST" }).catch(() => {});
    await onLeave();
  }
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void say(draft);
  };

  const active = order && (cart.items.length === 0 || orderId) ? order : null;
  const showCart = cart.items.length > 0 || !active;
  // In a group order every guest's allergies apply to the whole ticket (the server enforces it).
  const mine = [...new Set([...profile.allergens, ...avoid])];
  const everyonesAllergens = [...new Set([...mine, ...(group?.guests ?? []).flatMap((g) => g.allergens)])];
  const onItsWay = active !== null && cart.items.length === 0 && orderId !== null;
  const plate = cart.items.length ? cart.items : active && active.status !== "CANCELLED" ? active.items : [];
  const itemCount = cart.items.reduce((n, i) => n + i.quantity, 0);
  const lastGenie = messages.findLast((m) => m.role !== "update")?.id;

  return (
    <div className="app">
      <header className="bar">
        <Logo />
        <button type="button" className="who" onClick={() => setDialog("profile")}>
          {profile.diet === "nonveg" ? "Eats everything" : profile.diet}
          {mine.length > 0 && `, no ${mine.map((a) => a.replace("_", " ")).join(", no ")}`}, {profile.city}
        </button>
        <nav>
          <button type="button" className="plain" onClick={() => setDialog("group")}>{group ? `Group (${group.guests.length})` : "Order with friends"}</button>
          <button type="button" className="plain" onClick={() => setDialog("connect")}>Use your own AI</button>
          {messages.length > 0 && <button type="button" className="plain" onClick={newChat} disabled={busy}>New chat</button>}
        </nav>
      </header>

      <main className="chat">
        <ol className="messages" aria-live="polite" aria-busy={busy}>
          {messages.length === 0 && (
            <li className="hello">
              <h1>What are you hungry for?</h1>
              <p>Say it however you like, in English, Hinglish or Hindi. You&apos;ll always see the ticket before anything is ordered.</p>
            </li>
          )}
          {messages.map((m) => <MessageView key={m.id} message={m} isLast={m.id === lastGenie} busy={busy} onSay={say} />)}
        </ol>
        <div ref={end} />
      </main>

      <footer className="composer">
        {messages.length === 0 && ideas.length > 0 && (
          <div className="ideas">{ideas.map((i) => <button key={i} type="button" className="chip" onClick={() => say(i)}>{i}</button>)}</div>
        )}
        {(error || voice.problem) && <p className="error" role="alert">{error || voice.problem}</p>}
        <form onSubmit={submit}>
          <input
            ref={input} value={voice.listening ? voice.heard : draft} onChange={(e) => setDraft(e.target.value)} maxLength={1000} autoFocus
            placeholder={voice.listening ? "Listening…" : "What would you like?"} aria-label="Message Genie" readOnly={voice.listening}
          />
          {voice.supported && (
            <button type="button" className={`mic ${voice.listening ? "on" : ""}`} aria-pressed={voice.listening} aria-label={voice.listening ? "Stop listening" : "Speak your order"} onClick={voice.toggle} disabled={busy}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15a3.5 3.5 0 0 0 3.5-3.5v-5a3.5 3.5 0 0 0-7 0v5A3.5 3.5 0 0 0 12 15zM5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
            </button>
          )}
          <button className="primary" disabled={busy || !draft.trim()}>Send</button>
        </form>
        {voice.speaks && <button type="button" className="plain small" onClick={voice.toggleSpeaks}>Genie is reading replies aloud. Turn off</button>}
      </footer>

      <button type="button" className="sheet-toggle" aria-expanded={sheet} onClick={() => setSheet(!sheet)}>
        {sheet ? "Back to chat" : cart.items.length ? `Ticket: ${itemCount} ${itemCount === 1 ? "item" : "items"}, ${rupees(cart.total)}` : active ? `Order: ${active.status.replaceAll("_", " ").toLowerCase()}` : "Your plate is empty"}
      </button>
      <aside className={`rail ${sheet ? "open" : ""}`}>
        <TableView
          places={ticketPlate(plate)} view={onItsWay ? COVERED : OPEN} covered={onItsWay} thinking={busy} hot={active?.status === "PREPARING" || (active?.status === "DELIVERED" && !cart.items.length)}
          label={plate.length ? `${onItsWay ? "Under the lid" : "On your plate"}: ${plate.map((i) => `${i.quantity} ${i.name}`).join(", ")}` : "An empty brass plate"}
        />
        <div className="tickets">
        {active && <OrderTicket order={active} onCancel={() => { setSheet(false); void say("Cancel my order"); }} />}
        {showCart && <CartTicket cart={cart} diet={profile.diet} allergens={everyonesAllergens} busy={busy} onQuantity={changeQuantity} onOrder={() => { setSheet(false); void say("Show me the order preview"); }} />}
        </div>
      </aside>

      {dialog === "profile" && <ProfileDialog profile={profile} onClose={() => setDialog(null)} onLogout={logout} onSaved={(p) => { setProfile(p); void refreshCart(); }} />}
      {dialog === "connect" && <ConnectDialog onKey={() => setOutside(true)} onClose={() => setDialog(null)} />}
      {dialog === "group" && <GroupDialog group={group} onChange={(g) => { setGroup(g); void refreshCart(); }} onClose={() => setDialog(null)} />}
    </div>
  );
}
