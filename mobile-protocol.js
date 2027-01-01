export const MESSAGE_DURATIONS = [0, 5000, 10000, 20000, 60000];
export const MOBILE_TEXT_LIMIT = 500;
export const ROLL_CHANNEL = "com.custom.screenchat.diceRoll";
export const LOCAL_ROLL_CHANNEL = "com.custom.screenchat.localDiceRoll";
export const D20_EFFECT_CHANNEL = "com.custom.screenchat.criticalHit";
export const TYPICO_CHANNEL = "com.custom.screenchat.typico";
export const DICE_INITIATIVE_ID = "com.custom.screenchat.initiative";
export const LAYOUT_CHANNEL = "com.custom.screenchat.layoutChanged";
export const INVITE_PATTERN = /^(?:v1_)?[\w-]{24}$/;
export const HOST_KEY_PATTERN = /^[0-9a-f]{64}$/;
export const INVITE_REVOKED = 4001;
export const HOST_UNAVAILABLE = 4002;
export const HOST_REPLACED = 4003;

export function readD20Effect(value) {
  const { id, face } = typeof value === "string" ? { id: value, face: 20 } : value ?? {};
  if ((face === 1 || face === 20) && typeof id === "string" && /^[\da-f-]{36}$/i.test(id)) return { id, face };
}

export function readMobileDraft(value) {
  if (typeof value?.text !== "string" || !MESSAGE_DURATIONS.includes(value.duration) ||
      typeof value.color !== "string" || !/^#[0-9a-f]{6}$/i.test(value.color)) return;
  const text = value.text.trim();
  if (!text || text.length > MOBILE_TEXT_LIMIT) return;
  const draft = { text, duration: value.question === true ? 0 : value.duration, color: value.color };
  if (value.question === true) draft.question = true;
  const reply = value.replyTo;
  if (reply && typeof reply.id === "string" && reply.id.length <= 80 &&
      typeof reply.sender === "string" && typeof reply.excerpt === "string") {
    draft.replyTo = { id: reply.id, sender: reply.sender.slice(0, 80), excerpt: reply.excerpt.slice(0, 210) };
  }
  return draft;
}

export function readMobileRoll(value, isGM) {
  const maxRolls = isGM && value?.initiative === true ? 50 : 1;
  if (typeof value?.id !== "string" || !/^[\da-f-]{36}$/i.test(value.id) ||
      !Array.isArray(value.totals) || !value.totals.length || value.totals.length > maxRolls ||
      !value.totals.every((total) => Number.isSafeInteger(total) && Math.abs(total) <= 2000000)) return;
  const animations = value.totals.map((_, index) => {
    const animation = value.animations?.[index];
    const sides = animation?.sides;
    if (![4, 6, 8, 10, 12, 20].includes(sides) ||
        !Array.isArray(animation.values) || ![1, 2].includes(animation.values.length) ||
        !animation.values.every((face) => Number.isInteger(face) && face >= 1 && face <= sides)) {
      return { values: ["Σ"], keptIndex: -1 };
    }
    return {
      values: animation.values,
      keptIndex: animation.values.length === 2 ? Number(animation.keptIndex === 1) : -1,
      sides
    };
  });
  return {
    id: value.id,
    initiative: value.initiative === true,
    totals: value.totals,
    animations,
    rows: value.totals.map((_, index) => {
      const row = value.rows?.[index];
      return {
        label: typeof row?.label === "string" ? row.label.slice(0, 200) : "",
        detail: typeof row?.detail === "string" ? row.detail.slice(0, 1000) : ""
      };
    }),
    d20Faces: Array.isArray(value.d20Faces) ? [20, 1].filter((face) => value.d20Faces.includes(face)) : []
  };
}
