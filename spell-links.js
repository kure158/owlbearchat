function appendWebLink(parent, label, address) {
  let url;
  try { url = new URL(address); } catch { /* Leave invalid destinations as text. */ }
  if (!url || !["http:", "https:"].includes(url.protocol)) {
    parent.append(label);
    return;
  }
  const link = document.createElement("a");
  link.href = url.href;
  link.textContent = label;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  parent.append(link);
}

export function isSpellLinkTag(tag) {
  return tag === "link" || tag === "spell";
}

export function appendSpellText(parent, text, formatText = (value) => value) {
  let last = 0;
  for (const match of text.matchAll(/\{@(\w+) ([^{}]*)\}|https?:\/\/[^\s<>"{}]+/gi)) {
    parent.append(formatText(text.slice(last, match.index)));
    const [token, tag, content] = match;
    if (tag === "link") {
      const [label, address] = content.split("|");
      appendWebLink(parent, formatText(label), address ?? label);
    } else if (tag === "spell") {
      const [name, source, label] = content.split("|");
      const hash = [name, source || "PHB"].map((part) => encodeURIComponent(part.trim().toLowerCase())).join("_");
      appendWebLink(parent, formatText(label || name), `https://5e.tools/spells.html#${hash}`);
    } else if (tag) {
      parent.append(formatText(token));
    } else {
      let address = token.replace(/[.,!?;:]+$/, "");
      for (const [open, close] of [["(", ")"], ["[", "]"]]) {
        while (address.endsWith(close) && address.split(close).length > address.split(open).length) {
          address = address.slice(0, -1);
        }
      }
      appendWebLink(parent, address, address);
      parent.append(token.slice(address.length));
    }
    last = match.index + token.length;
  }
  parent.append(formatText(text.slice(last)));
}
