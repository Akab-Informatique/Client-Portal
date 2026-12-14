import { useCallback, useState } from "react";

/** A value kept per computer in localStorage (display preferences only, never sent to the server). */
function useStored<T>(key: string, init: T, parse: (raw: unknown) => T | undefined): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      if (raw != null) {
        const p = parse(JSON.parse(raw));
        if (p !== undefined) return p;
      }
    } catch {
      /* ignore */
    }
    return init;
  });
  const set = useCallback(
    (nv: T) => {
      setV(nv);
      try {
        localStorage.setItem(key, JSON.stringify(nv));
      } catch {
        /* ignore */
      }
    },
    [key],
  );
  return [v, set];
}

export type LayoutMode = "auto" | "manual";
export type FlowMode = "none" | "selection" | "all";

export function useMapPrefs() {
  const [layout, setLayout] = useStored<LayoutMode>("akab.processMap.layout", "auto", (r) => (r === "auto" || r === "manual" ? r : undefined));
  const [flows, setFlows] = useStored<FlowMode>("akab.processMap.flows", "selection", (r) => (r === "none" || r === "selection" || r === "all" ? r : undefined));
  const [openArr, setOpenArr] = useStored<string[]>("akab.processMap.openSteps", [], (r) => (Array.isArray(r) ? r.filter((x): x is string => typeof x === "string") : undefined));
  const open = new Set(openArr);
  const toggleOpen = (id: string) => setOpenArr(open.has(id) ? openArr.filter((x) => x !== id) : [...openArr, id]);
  return { layout, setLayout, flows, setFlows, open, toggleOpen, setOpenAll: setOpenArr };
}
export type MapPrefs = ReturnType<typeof useMapPrefs>;
