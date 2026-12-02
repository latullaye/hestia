// A computer (or a tablet held wide): from 1024 px, Hestia lays itself out for a big screen (a sidebar instead of the
// tab bar, several columns). The same rule as the CSS (@media (min-width: 1024px)), for the few screens that show more
// on a big screen (the whole week of the agenda, the plan's columns).
import { useEffect, useState } from "react";

export const DESKTOP = "(min-width: 1024px)";
export function useDesktop(): boolean {
  const [on, setOn] = useState(() => typeof matchMedia === "function" && matchMedia(DESKTOP).matches);
  useEffect(() => {
    const mq = matchMedia(DESKTOP), change = () => setOn(mq.matches);
    mq.addEventListener("change", change);
    return () => mq.removeEventListener("change", change);
  }, []);
  return on;
}
