import type { VegType } from "@/domain/diet";

/** The square-and-dot mark printed on every food packet in India. */
export function VegMark({ type }: { type: VegType }) {
  const label = type === "veg" ? "Vegetarian" : type === "egg" ? "Contains egg" : "Non-vegetarian";
  return (
    <svg className={`vegmark ${type}`} viewBox="0 0 16 16" role="img" aria-label={label}>
      <title>{label}</title>
      <rect x="1" y="1" width="14" height="14" rx="1.5" fill="none" stroke="currentColor" strokeWidth="2" />
      {type === "nonveg" ? <path d="M8 4l4.2 7.5H3.8z" fill="currentColor" /> : <circle cx="8" cy="8" r="3.6" fill="currentColor" />}
    </svg>
  );
}

export function Spice({ level }: { level: number }) {
  return (
    <span className="spice" role="img" aria-label={`Spice ${level} of 5`} title={`Spice ${level} of 5`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <i key={i} className={i <= level ? "on" : ""} />
      ))}
    </span>
  );
}

/** A heading whose full stop is one of the hackathon's small squares. */
export function Stop({ evil = false }: { evil?: boolean }) {
  return <span className={evil ? "stop evil" : "stop"}>.</span>;
}

export function Logo() {
  return (
    <span className="logo">
      <svg viewBox="0 0 32 32" aria-hidden="true">
        <rect width="32" height="32" fill="#ffc800" />
        <path fill="#0f1b33" transform="translate(2.2 2.2) scale(.86)" d="M14.5 6.2a1.7 1.7 0 0 1 1 3.1c2.1.3 3.8 1.3 4.6 2.9H8.9c.8-1.6 2.5-2.6 4.6-2.9a1.7 1.7 0 0 1 1-3.1zM7.2 13.5h14.3c3.6-.4 4.4-3.7 8.9-4.3-.7 6.2-3.7 10.6-9.2 11.6a10 10 0 0 1-4.2 2.3l2.7 3.3H9.3l2.7-3.3c-2.7-.7-4.8-2.4-5.6-4.7C2.6 18 1.4 16 1.8 14c.4-1.9 2.5-2.6 5-1.6zm-3.6 1c-.2 1 .6 1.8 2.2 2.1-.1-.8 0-1.6.3-2.3-1.3-.6-2.3-.6-2.5.2z" />
      </svg>
      Twiggy Genie
    </span>
  );
}
