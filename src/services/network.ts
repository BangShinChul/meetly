import { invoke } from '@tauri-apps/api/core';

type Listener = (online: boolean) => void;

let currentStatus = navigator.onLine;
const listeners = new Set<Listener>();
let pollTimer: ReturnType<typeof setInterval> | null = null;

function notify(online: boolean) {
  if (online === currentStatus) return;
  currentStatus = online;
  listeners.forEach((fn) => fn(online));
}

async function poll() {
  try {
    const online = await invoke<boolean>('check_network');
    notify(online);
  } catch {
    notify(false);
  }
}

// Browser online/offline events for instant detection
window.addEventListener('online', () => notify(true));
window.addEventListener('offline', () => notify(false));

export function getNetworkStatus(): boolean {
  return currentStatus;
}

export function onNetworkChange(fn: Listener): () => void {
  listeners.add(fn);
  // Start polling when first listener subscribes
  if (listeners.size === 1 && !pollTimer) {
    pollTimer = setInterval(poll, 10_000);
    poll(); // immediate check
  }
  return () => {
    listeners.delete(fn);
    if (listeners.size === 0 && pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  };
}
