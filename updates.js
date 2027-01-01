// Published builds live in /v/<release>/ (see tools/build-pages.mjs). Other
// hosts, such as the mobile relay or a local server, have no release.
export const RELEASE = new URL(import.meta.url).pathname.match(/\/v\/([^/]+)\/updates\.js$/)?.[1];

const CHECK_INTERVAL_MS = 5 * 60 * 1000;
// Browsers may reuse the old manifest.json for 10 minutes, so an earlier
// refresh could load the old release again.
const MANIFEST_CACHE_MS = 11 * 60 * 1000;

export async function updateAvailable() {
  if (!RELEASE) return false;
  const response = await fetch(new URL("../../release.json", import.meta.url), { cache: "no-store" });
  if (!response.ok) throw new Error(`release.json: HTTP ${response.status}`);
  const { release, publishedAt } = await response.json();
  return typeof release === "string" && release !== RELEASE && Date.now() - publishedAt > MANIFEST_CACHE_MS;
}

// Calls notify at most once.
export function watchForUpdate(notify) {
  if (!RELEASE) return;
  const check = async () => {
    try {
      if (await updateAvailable()) {
        clearInterval(timer);
        notify();
      }
    } catch (error) {
      console.warn("Kontrola nové verze", error);
    }
  };
  const timer = setInterval(check, CHECK_INTERVAL_MS);
  check();
}
