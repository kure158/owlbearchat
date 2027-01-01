const CLIP_COUNT = 13;

export function playRollSound() {
  const clip = Math.floor(Math.random() * CLIP_COUNT) + 1;
  const audio = new Audio(new URL(`./sounds/roll${clip}.mp3`, import.meta.url).href);
  return audio.play();
}

export function playTypico() {
  const audio = new Audio();
  const fileName = audio.canPlayType("audio/quicktime") ? "typico.mov" : "typico.mp3";
  audio.src = new URL(`sounds/${fileName}`, location.href).href;
  audio.volume = 0.3;
  return audio.play();
}
