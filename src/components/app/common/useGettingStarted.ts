import { useState } from "react";
import { useAuth } from "../../../contexts/AuthContext";

const sessionPreferences = new Map<string, boolean>();

function readPreference(key: string) {
  if (sessionPreferences.has(key)) return sessionPreferences.get(key)!;
  try { return localStorage.getItem(key) !== "hidden"; } catch { return true; }
}

export function useGettingStarted() {
  const { firebaseUser, membership } = useAuth();
  const key = `paysync:getting-started:v1:${firebaseUser?.uid ?? "guest"}:${membership?.academyId ?? "none"}`;
  const [preference, setPreference] = useState(() => ({ key, enabled: readPreference(key) }));
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const enabled = preference.key === key ? preference.enabled : readPreference(key);

  function setEnabled(next: boolean) {
    sessionPreferences.set(key, next);
    try {
      localStorage.setItem(key, next ? "visible" : "hidden");
      setPersisted(true);
    } catch { setPersisted(false); }
    setPreference({ key, enabled: next });
  }

  return { enabled, setEnabled, persisted };
}
