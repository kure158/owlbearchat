// Older WebKit versions provide secure random bytes even when randomUUID is unavailable.
export function createId() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// Embedded browsers can expose Web Locks while denying requests to the API.
// Fall back only if the protected operation has not started, so a failed send
// can never cause a duplicate message.
export async function withBrowserLock(name, operation, options) {
  let started = false;
  try {
    const locks = navigator.locks;
    if (typeof locks?.request === "function") {
      const callback = (lock) => {
        started = true;
        return operation(lock);
      };
      return await (options ? locks.request(name, options, callback) : locks.request(name, callback));
    }
  } catch (error) {
    if (started) throw error;
    console.warn("Web Locks unavailable", error);
  }
  return operation();
}

export function timeoutSignal(milliseconds) {
  if (typeof AbortSignal.timeout === "function") return AbortSignal.timeout(milliseconds);
  const controller = new AbortController();
  setTimeout(() => controller.abort(), milliseconds);
  return controller.signal;
}
