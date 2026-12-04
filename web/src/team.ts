import { useEffect, useState } from "react";
import type { TeamSummary } from "../../src/portal/team-contracts";
import { api } from "./api";

const changedEvent = "nimbo:team-changed";
export function teamChanged() {
  window.dispatchEvent(new Event(changedEvent));
}
export function useTeamSummary(enabled: boolean) {
  const [summary, setSummary] = useState<TeamSummary>();
  useEffect(() => {
    if (!enabled) {
      setSummary(undefined);
      return;
    }
    let active = true;
    const load = () =>
      void api<TeamSummary>("/admin-access/summary")
        .then((value) => {
          if (active) setSummary(value);
        })
        .catch(() => {
          /* Preserve a última contagem durante falhas temporárias. */
        });
    load();
    const timer = window.setInterval(load, 30000);
    window.addEventListener(changedEvent, load);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener(changedEvent, load);
    };
  }, [enabled]);
  return summary;
}
