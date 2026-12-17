const CLIP_COUNT = 13;

export function playRollSound() {
  const clip = Math.floor(Math.random() * CLIP_COUNT) + 1;
  const audio = new Audio(new URL(`./sounds/roll${clip}.mp3`, import.meta.url).href);
  return audio.play();
}
