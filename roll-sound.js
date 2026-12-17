const CHANNEL = "com.custom.screenchat.rollSound";
const CLIP_COUNT = 13;

export function announceRollSound(OBR) {
  const clip = Math.floor(Math.random() * CLIP_COUNT) + 1;
  return OBR.broadcast.sendMessage(CHANNEL, clip, { destination: "ALL" });
}

export function listenForRollSounds(OBR) {
  OBR.broadcast.onMessage(CHANNEL, ({ data: clip }) => {
    if (!Number.isInteger(clip) || clip < 1 || clip > CLIP_COUNT) return;
    const audio = new Audio(new URL(`./sounds/roll${clip}.mp3`, import.meta.url).href);
    audio.play().catch(console.error);
  });
}
