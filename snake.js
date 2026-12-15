const SIZE = 18;
const START_TICK_MS = 62.5;
const SPEED_RAMP_MS = 3 * 60 * 1000;
const MAX_SPEED_MULTIPLIER = 4;
const SCORE_PREFIX = "com.custom.screenchat.snake.score.";
const DIRECTIONS = { ArrowUp: -SIZE, ArrowDown: SIZE, ArrowLeft: -1, ArrowRight: 1 };
const LETTERS = { w: "ArrowUp", s: "ArrowDown", a: "ArrowLeft", d: "ArrowRight" };

function chooseFood(body, random) {
  const occupied = new Set(body);
  const free = Array.from({ length: SIZE * SIZE }, (_, index) => index)
    .filter((index) => !occupied.has(index));
  return free.length ? free[Math.floor(random() * free.length)] : null;
}

export function newSnakeRound(random = Math.random) {
  const head = SIZE * 8 + 8;
  const body = [head, head - 1, head - 2];
  return { body, direction: 1, food: chooseFood(body, random), score: 0, ended: false };
}

export function stepSnake(state, turn, random = Math.random) {
  if (state.ended) return state;
  const direction = turn && turn !== -state.direction ? turn : state.direction;
  const head = state.body[0];
  const next = head + direction;
  const eating = next === state.food;
  const hitsWall = next < 0 || next >= SIZE * SIZE ||
    (direction === -1 && head % SIZE === 0) || (direction === 1 && head % SIZE === SIZE - 1);
  if (hitsWall || (eating ? state.body : state.body.slice(0, -1)).includes(next)) {
    return { ...state, ended: true };
  }
  const body = [next, ...(eating ? state.body : state.body.slice(0, -1))];
  const food = eating ? chooseFood(body, random) : state.food;
  return { body, direction, food, score: state.score + Number(eating), ended: food === null };
}

function readScores(entries) {
  if (!Array.isArray(entries)) return [];
  return entries.filter((entry) => typeof entry?.id === "string" && typeof entry.name === "string" &&
    Number.isInteger(entry.score) && entry.score > 0 && entry.score <= SIZE * SIZE - 3 &&
    Number.isFinite(entry.at));
}

function bestThree(entries) {
  return entries.sort((a, b) => b.score - a.score || a.at - b.at || a.id.localeCompare(b.id)).slice(0, 3);
}

export function snakeLeaderboard(metadata) {
  return bestThree(Object.entries(metadata ?? {}).filter(([key]) => key.startsWith(SCORE_PREFIX))
    .flatMap(([, value]) => readScores(value)));
}

export async function submitSnakeScore(OBR, score, announce) {
  if (score <= 0) return snakeLeaderboard(await OBR.room.getMetadata());
  const key = SCORE_PREFIX + OBR.player.id;
  const submit = async () => {
    const name = await OBR.player.getName();
    const metadata = await OBR.room.getMetadata();
    const previousBest = snakeLeaderboard(metadata)[0]?.score ?? 0;
    const entry = { id: crypto.randomUUID(), name, score, at: Date.now() };
    const scores = bestThree([...readScores(metadata[key]), entry]);
    if (!scores.includes(entry)) return snakeLeaderboard(metadata);
    await OBR.room.setMetadata({ [key]: scores });
    const leaderboard = snakeLeaderboard(await OBR.room.getMetadata());
    if (score > previousBest && leaderboard[0]?.id === entry.id) await announce(entry);
    return leaderboard;
  };
  return navigator.locks ? navigator.locks.request(`${OBR.room.id}.${key}`, submit) : submit();
}

export function initSnake({ content, submit, readLeaderboard, watchLeaderboard, resume }) {
  const board = content.querySelector("canvas");
  const context = board.getContext("2d");
  const size = board.width / SIZE;
  const start = content.querySelector("#snake-start");
  const points = content.querySelector("#snake-points");
  const status = content.querySelector("#snake-status");
  const leaderboard = content.querySelector("#snake-leaderboard");
  const scores = content.querySelector("#snake-scores");
  let state = resume?.state ?? newSnakeRound();
  let running = Boolean(resume?.running && !state.ended);
  let elapsed = resume?.elapsed ?? 0;
  let tickMs = resume?.tickMs ?? START_TICK_MS;
  let activeSince;
  let timer;
  let saving = false;
  let turn;
  let rows = [];

  const renderScores = () => {
    scores.replaceChildren(...rows.map(({ score, name }) => {
      const item = document.createElement("li");
      item.textContent = `${name} · ${score} b.`;
      return item;
    }));
    if (!scores.children.length) {
      const empty = document.createElement("li");
      empty.textContent = "Zatím bez skóre.";
      scores.append(empty);
    }
  };
  const render = () => {
    context.fillStyle = "#14171d";
    context.fillRect(0, 0, board.width, board.height);
    const cell = (index, color) => {
      context.fillStyle = color;
      context.fillRect(index % SIZE * size + 1, Math.floor(index / SIZE) * size + 1, size - 2, size - 2);
    };
    if (state.food !== null) cell(state.food, "#ff8291");
    state.body.forEach((index, i) => cell(index, i === 0 ? "#fff0a1" : "#ffdb57"));
    points.textContent = `${state.score} b.`;
    leaderboard.hidden = !state.ended;
    start.textContent = state.ended ? "Hrát znovu" : running ? "Pauza" : "Hrát";
  };
  const showEnd = () => {
    status.textContent = state.food === null ? "Vyplnil jsi celé hřiště." : "Konec hry.";
    renderScores();
  };
  const readScoresNow = async () => {
    try { rows = await readLeaderboard(); renderScores(); } catch (error) { console.error(error); }
  };
  watchLeaderboard((next) => {
    rows = next;
    if (state.ended) renderScores();
  });
  if (state.ended) {
    showEnd();
    readScoresNow();
  } else if (running) status.textContent = "Ovládání šipkami nebo klávesami WASD.";
  start.addEventListener("click", () => {
    if (saving) return;
    if (state.ended) {
      state = newSnakeRound();
      turn = undefined;
      elapsed = 0;
      tickMs = START_TICK_MS;
    }
    running = !running;
    status.textContent = running ? "Ovládání šipkami nebo klávesami WASD." : "Pozastaveno.";
    render();
    syncClock();
  });
  document.addEventListener("keydown", (event) => {
    const key = LETTERS[event.key.toLowerCase()] ?? event.key;
    const direction = Object.hasOwn(DIRECTIONS, key) ? DIRECTIONS[key] : undefined;
    if (!direction || !running || content.hidden || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    if (!turn && direction !== state.direction && direction !== -state.direction) turn = direction;
  });
  const canPlay = () => running && !content.hidden && !document.hidden;
  const activeTime = () => elapsed + (activeSince === undefined ? 0 : performance.now() - activeSince);
  const syncClock = () => {
    if (canPlay()) {
      activeSince ??= performance.now();
      timer ??= setTimeout(tick, tickMs);
    } else {
      elapsed = activeTime();
      activeSince = undefined;
      clearTimeout(timer);
      timer = undefined;
    }
  };
  const tick = async () => {
    timer = undefined;
    if (!canPlay()) {
      syncClock();
      return;
    }
    const previousScore = state.score;
    state = stepSnake(state, turn);
    turn = undefined;
    if (state.score > previousScore) {
      const progress = Math.min(activeTime() / SPEED_RAMP_MS, 1);
      tickMs = START_TICK_MS / (1 + progress * (MAX_SPEED_MULTIPLIER - 1));
    }
    if (state.ended) running = false;
    syncClock();
    render();
    if (!state.ended) return;
    showEnd();
    saving = true;
    start.disabled = true;
    try {
      rows = await submit(state.score);
      renderScores();
      leaderboard.scrollIntoView({ block: "nearest" });
    } catch (error) {
      console.error(error);
      status.textContent += " Skóre se nepodařilo potvrdit.";
      await readScoresNow();
    } finally {
      saving = false;
      start.disabled = false;
    }
  };
  new MutationObserver(syncClock).observe(content, { attributes: true, attributeFilter: ["hidden"] });
  document.addEventListener("visibilitychange", syncClock);
  syncClock();
  render();
  return () => ({ state, running, elapsed: activeTime(), tickMs });
}
