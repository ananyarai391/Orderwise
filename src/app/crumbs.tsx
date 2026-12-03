import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

/** Detail pages publish the record they show (e.g. "SO-2026-0018") so the top bar breadcrumb can display it. */
const Ctx = createContext<{ crumb: string | null; set: (c: string | null) => void }>({ crumb: null, set: () => {} });

export function CrumbProvider({ children }: { children: ReactNode }) {
  const [crumb, set] = useState<string | null>(null);
  return <Ctx.Provider value={{ crumb, set }}>{children}</Ctx.Provider>;
}
export const useCrumbValue = () => useContext(Ctx).crumb;
export function useCrumb(label: string | null | undefined) {
  const { set } = useContext(Ctx);
  useEffect(() => {
    set(label ?? null);
    return () => set(null);
  }, [label, set]);
}
