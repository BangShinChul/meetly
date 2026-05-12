import { useState, useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";

export interface NetworkStatus {
  is_online: boolean;
  last_checked: number;
  offline_since: string | null;
}

export function useNetworkStatus(): NetworkStatus {
  const [status, setStatus] = useState<NetworkStatus>({
    is_online: true,
    last_checked: Date.now(),
    offline_since: null,
  });
  const offlineSinceRef = useRef<string | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setInterval>;

    const check = async () => {
      let online = true;
      try {
        online = await invoke<boolean>("check_network");
      } catch {
        online = false;
      }

      if (!online && !offlineSinceRef.current) {
        offlineSinceRef.current = new Date().toISOString();
      } else if (online) {
        offlineSinceRef.current = null;
      }

      setStatus({
        is_online: online,
        last_checked: Date.now(),
        offline_since: offlineSinceRef.current,
      });
    };

    check();
    timer = setInterval(check, 30_000);
    return () => clearInterval(timer);
  }, []);

  return status;
}
