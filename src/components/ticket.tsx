"use client";

import { useState } from "react";
import type { Allergen, Diet } from "@/domain/diet";
import { type Cart, type Order, rupees } from "./api";
import { VegMark } from "./bits";

const STEPS = [
  ["PLACED", "Placed"],
  ["ACCEPTED", "Accepted"],
  ["PREPARING", "Being cooked"],
  ["OUT_FOR_DELIVERY", "On the way"],
  ["DELIVERED", "Delivered"],
] as const;

/** The live cart, drawn as the paper ticket a kitchen would print. */
export function CartTicket({ cart, diet, allergens, busy, onQuantity, onOrder }: {
  cart: Cart; diet: Diet; allergens: readonly Allergen[]; busy: boolean; onQuantity: (dishId: string, quantity: number) => void; onOrder: () => void;
}) {
  if (!cart.items.length) {
    return (
      <section className="ticket blank" aria-label="Your cart">
        <h2>Your ticket is blank</h2>
        <p>Dishes appear here as Genie adds them.</p>
      </section>
    );
  }
  const { budget } = cart;
  return (
    <section className="ticket" aria-label="Your cart">
      <h2>{cart.restaurant!.name}</h2>
      <ul>
        {cart.items.map((i) => (
          <li key={i.dish_id}>
            <VegMark type={i.veg_type} />
            <span className="dish">{i.name}</span>
            <span className="qty">
              <button type="button" disabled={busy} aria-label={`One less ${i.name}`} onClick={() => onQuantity(i.dish_id, i.quantity - 1)}>−</button>
              <b>{i.quantity}</b>
              <button type="button" disabled={busy || i.quantity >= 50} aria-label={`One more ${i.name}`} onClick={() => onQuantity(i.dish_id, i.quantity + 1)}>+</button>
            </span>
            <span className="price">{rupees(i.line_total)}</span>
          </li>
        ))}
      </ul>
      <dl>
        <div className="total"><dt>Total</dt><dd>{rupees(cart.total)}</dd></div>
        <div><dt>Arrives in</dt><dd>about {cart.eta_minutes} min</dd></div>
        {budget.limit !== null && (
          <div className={budget.within_budget ? "" : "over"}>
            <dt>Your budget</dt>
            <dd>{budget.within_budget ? `${rupees(budget.limit - cart.total)} left` : `${rupees(budget.over_by)} over`}</dd>
          </div>
        )}
      </dl>
      {cart.problems.length ? (
        <p className="stamp bad" role="alert">{cart.problems.join(". ")}</p>
      ) : (
        <p className="stamp">Checked: {[...(diet === "nonveg" ? [] : [diet]), ...(allergens.length ? allergens.map((a) => `no ${a.replace("_", " ")}`) : ["no allergies listed"])].join(", ")}</p>
      )}
      <button type="button" className="primary" disabled={busy || cart.problems.length > 0} onClick={onOrder}>Review order</button>
    </section>
  );
}

export function OrderTicket({ order, onCancel }: { order: Order; onCancel: () => void }) {
  const [open, setOpen] = useState(false);
  const reached = STEPS.findIndex(([s]) => s === order.status);
  const cancelled = order.status === "CANCELLED";
  return (
    <section className="ticket" aria-label="Your order">
      <h2>{order.restaurant.name}</h2>
      <p className="eta" aria-live="polite">
        {cancelled ? "Cancelled" : order.status === "DELIVERED" ? "Delivered. Enjoy!" : <><b>{order.minutes_left}</b> min to go</>}
      </p>
      {!cancelled && (
        <ol className="steps">
          {STEPS.map(([key, label], i) => (
            <li key={key} className={i < reached ? "past" : i === reached ? "now" : ""} aria-current={i === reached ? "step" : undefined}>{label}</li>
          ))}
        </ol>
      )}
      <ul>
        {order.items.map((i) => (
          <li key={i.dish_id}><span className="dish">{i.quantity} × {i.name}</span><span className="price">{rupees(i.line_total)}</span></li>
        ))}
      </ul>
      <dl><div className="total"><dt>Total</dt><dd>{rupees(order.total)}</dd></div></dl>
      <button type="button" className="plain" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide safety checks" : "See safety checks"}</button>
      {open && (
        <ul className="checks">
          {order.safety_receipt.checks.map((c) => <li key={c.check}>{c.detail}</li>)}
        </ul>
      )}
      {order.can_cancel && <button type="button" className="plain danger" onClick={onCancel}>Cancel order</button>}
    </section>
  );
}
