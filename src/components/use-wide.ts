import { useSyncExternalStore } from "react";

const query = window.matchMedia("(min-width: 900px)");
const subscribe = (changed: () => void) => {
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
};
/** Is there room for text next to the plate? */
export const useWide = () => useSyncExternalStore(subscribe, () => query.matches);
