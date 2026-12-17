const CHANNEL = "com.custom.screenchat.criticalHit";
const MODAL_LAYER = "com.custom.screenchat.modalLayer";

export async function openRegularModal(OBR, options, { ifAvailable = false } = {}) {
  const open = async () => {
    await OBR.modal.open(options);
    return true;
  };
  if (!navigator.locks) return open();
  return navigator.locks.request(MODAL_LAYER, { mode: "shared", ifAvailable },
    (lock) => lock ? open() : false);
}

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
    try {
      const open = () => showCriticalHit(OBR, id);
      await (navigator.locks ? navigator.locks.request(MODAL_LAYER, open) : open());
    } catch (error) {
      console.error(error);
    }
  });
}

async function showCriticalHit(OBR, id) {
  const url = new URL("critical-hit.html", import.meta.url);
  url.searchParams.set("id", id);
  url.searchParams.set("v", "0.12.33");
  const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(id);
  let timeout;
  const finished = new Promise((resolve) => {
    timeout = setTimeout(resolve, 10000);
    if (channel) channel.onmessage = ({ data }) => { if (data === "finished") resolve(); };
  });
  try {
    await OBR.modal.open({
      id, url: url.href, fullScreen: true, hidePaper: true, hideBackdrop: true, disablePointerEvents: true
    });
    await finished;
    await OBR.modal.close(id);
  } finally {
    clearTimeout(timeout);
    channel?.close();
  }
}
