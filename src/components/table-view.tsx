import { type ReactNode, useEffect, useRef, useState } from "react";
import type { Place, Table, View } from "@/scene/table";

const hasWebGl = (() => {
  let known: boolean | undefined;
  return () => (known ??= !!document.createElement("canvas").getContext("webgl2"));
})();

/**
 * The 3D table as a React component. The scene is a separate download, so the page can be read and used
 * before it arrives. Without WebGL the picture underneath simply stays.
 */
export function TableView({ places, view, covered = false, thinking = false, hot = false, picture, onTable, label, children }: {
  places: readonly Place[]; view: View; covered?: boolean; thinking?: boolean; hot?: boolean; /** Shown while the scene loads, and for good where WebGL is missing. */ picture?: { loading: string; instead: string };
  onTable?: (table: Table | null) => void; label: string; children?: ReactNode;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [table, setTable] = useState<Table | null>(null);
  const [flat, setFlat] = useState(!hasWebGl());
  const first = useRef({ view, places, onTable });

  useEffect(() => {
    if (!hasWebGl()) return;
    let made: Table | null = null;
    let left = false;
    void import("@/scene/table").then(async ({ Table }) => {
      if (left || !canvas.current) return;
      made = await Table.open(canvas.current, first.current.view, first.current.places.map((p) => p.dish));
      if (left) return made.dispose();
      setTable(made);
      first.current.onTable?.(made);
    }).catch((error: Error) => {
      console.warn("The 3D table could not start:", error.message);
      setFlat(true);
    });
    return () => {
      left = true;
      first.current.onTable?.(null);
      made?.dispose();
    };
  }, []);

  const wanted = JSON.stringify(places);
  useEffect(() => table?.serve(JSON.parse(wanted) as Place[]), [table, wanted]);
  useEffect(() => table?.cover(covered), [table, covered]);
  useEffect(() => table?.think(thinking), [table, thinking]);
  useEffect(() => table?.hot(hot), [table, hot]);
  const { shiftX, shiftY, distance, tilt } = view;
  useEffect(() => table?.setView({ shiftX, shiftY, distance, tilt }), [table, shiftX, shiftY, distance, tilt]);

  return (
    <div className={`table ${table ? "ready" : ""}`} style={picture ? { backgroundImage: `url(${flat ? picture.instead : picture.loading})` } : undefined}>
      <canvas ref={canvas} role="img" aria-label={label} />
      {children}
    </div>
  );
}
