const CHANNEL = "com.custom.screenchat.criticalHit";

export function announceCriticalHit(OBR) {
  return OBR.broadcast.sendMessage(CHANNEL, crypto.randomUUID(), { destination: "ALL" });
}

export function listenForCriticalHits(OBR) {
  const seen = new Set();
  OBR.broadcast.onMessage(CHANNEL, async ({ data }) => {
    if (typeof data !== "string" || !/^[\da-f-]{36}$/i.test(data) || seen.has(data)) return;
    seen.add(data);
    if (seen.size > 200) seen.delete(seen.values().next().value);
    const id = `${CHANNEL}.${data}`;
    const url = new URL("critical-hit.html", import.meta.url);
    url.searchParams.set("id", id);
    try {
      await OBR.modal.open({
        id, url: url.href, fullScreen: true, hidePaper: true, hideBackdrop: true, disablePointerEvents: true
      });
      setTimeout(() => OBR.modal.close(id).catch(() => {}), 10000);
    } catch (error) {
      console.error(error);
    }
  });
}
