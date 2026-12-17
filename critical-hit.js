import { D20_EFFECT_CHANNEL, readD20Effect } from "./mobile-protocol.js?v=0.12.38";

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

export function announceD20Effect(OBR, face) {
  const id = crypto.randomUUID();
  return OBR.broadcast.sendMessage(D20_EFFECT_CHANNEL, face === 20 ? id : { id, face }, { destination: "ALL" });
}

export function listenForD20Effects(OBR) {
  const seen = new Set();
  OBR.broadcast.onMessage(D20_EFFECT_CHANNEL, async ({ data }) => {
    const effect = readD20Effect(data);
    if (!effect || seen.has(effect.id)) return;
    seen.add(effect.id);
    if (seen.size > 200) seen.delete(seen.values().next().value);
    const id = `${D20_EFFECT_CHANNEL}.${effect.id}`;
    try {
      const open = () => showD20Effect(OBR, id, effect.face);
      await (navigator.locks ? navigator.locks.request(MODAL_LAYER, open) : open());
    } catch (error) {
      console.error(error);
    }
  });
}

async function showD20Effect(OBR, id, face) {
  const url = new URL("critical-hit.html", import.meta.url);
  url.searchParams.set("id", id);
  url.searchParams.set("face", String(face));
  url.searchParams.set("v", "0.12.38");
  const windowApi = OBR.modal ?? OBR.popover;
  const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(id);
  let timeout;
  const finished = new Promise((resolve) => {
    timeout = setTimeout(resolve, 10000);
    if (channel) channel.onmessage = ({ data }) => { if (data === "finished") resolve(); };
  });
  try {
    await windowApi.open({
      id, url: url.href, fullScreen: true, hidePaper: true, hideBackdrop: true, disablePointerEvents: true
    });
    await finished;
    await windowApi.close(id);
  } finally {
    clearTimeout(timeout);
    channel?.close();
  }
}
