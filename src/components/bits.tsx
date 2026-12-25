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

export function Logo() {
  return (
    <span className="logo">
      <svg viewBox="0 0 32 32" aria-hidden="true">
        <path d="M4 20c0-7 6-13 15-14 5-.6 8-2 9-3 1 9-3 20-14 22-3 .5-6 0-8-1l-3 4-2-1.5 4-5c-.7-.5-1-1-1-1.5z" fill="var(--haldi)" />
        <path d="M7 23c4-6 9-10 16-14" stroke="var(--leaf)" strokeWidth="1.8" fill="none" strokeLinecap="round" />
      </svg>
      Twiggy Genie
    </span>
  );
}
