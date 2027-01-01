import { createId } from "./browser-compat.js";
import { openRegularModal } from "./critical-hit.js";

export const WINDOW_BAR_HEIGHT = 48;

export function bestiaryWindowHeight(viewportHeight, top, desiredHeight) {
  const maximum = Math.min(viewportHeight * 0.9, viewportHeight - Math.max(0, top) - 20);
  return Math.max(1, Math.floor(Math.min(maximum, Math.max(WINDOW_BAR_HEIGHT, desiredHeight))));
}

function previewChannel(id) {
  return new BroadcastChannel(id);
}

function snapshot(surface) {
  const root = document.documentElement.cloneNode(false);
  const body = document.body.cloneNode(false);
  const head = document.createElement("head");
  const base = document.createElement("base");
  base.href = location.href;
  const css = document.createElement("style");
  css.textContent = "* { animation: none !important; transition: none !important; }";
  head.append(base, ...Array.from(document.querySelectorAll("style, link[rel=stylesheet]"),
    (node) => node.cloneNode(true)), css);
  const copy = surface.cloneNode(true);
  const originalNodes = [surface, ...surface.querySelectorAll("*")];
  const copiedNodes = [copy, ...copy.querySelectorAll("*")];
  const scroll = [];
  originalNodes.forEach((node, index) => {
    const clone = copiedNodes[index];
    if (node.scrollTop || node.scrollLeft) {
      clone.dataset.previewScroll = scroll.length;
      scroll.push([node.scrollLeft, node.scrollTop]);
    }
    if (node instanceof HTMLInputElement && node.type !== "file") {
      clone.setAttribute("value", node.value);
      clone.toggleAttribute("checked", node.checked);
    } else if (node instanceof HTMLTextAreaElement) {
      clone.textContent = node.value;
    } else if (node instanceof HTMLOptionElement) {
      clone.toggleAttribute("selected", node.selected);
    } else if (node instanceof HTMLIFrameElement || node instanceof HTMLCanvasElement) {
      const substitute = document.createElement(node instanceof HTMLIFrameElement ? "div" : "img");
      for (const { name, value } of clone.attributes) {
        if (name !== "src" && name !== "srcdoc") substitute.setAttribute(name, value);
      }
      if (node instanceof HTMLCanvasElement) {
        try { substitute.src = node.toDataURL(); } catch { /* The canvas may contain cross-origin media. */ }
      }
      clone.replaceWith(substitute);
    } else if (node.matches("script, object, embed, video, audio")) {
      clone.remove();
    }
  });
  root.append(head, surface === document.body ? copy : body);
  if (surface !== document.body) body.append(copy);
  return { html: "<!doctype html>" + root.outerHTML, scroll };
}

function livePreview(OBR, surface, width, height, position) {
  if (!OBR.modal || typeof BroadcastChannel === "undefined") return;
  const id = `com.custom.screenchat.drag.${createId()}`;
  const channel = previewChannel(id);
  const url = new URL("drag-preview.html", location.href);
  url.searchParams.set("id", id);
  const savedOpacity = surface.style.opacity;
  let drawn = false;
  let finished = false;
  let closed = false;
  let markDrawn;
  const drawing = new Promise((resolve) => { markDrawn = resolve; });
  const opened = openRegularModal(OBR, {
    id, url: url.href, fullScreen: true, hidePaper: true, hideBackdrop: true, disablePointerEvents: true
  }, { ifAvailable: true });
  const restore = () => { surface.style.opacity = savedOpacity; };
  const close = () => {
    if (closed) return;
    closed = true;
    window.removeEventListener("pagehide", onPageHide);
    markDrawn(false);
    restore();
    channel.postMessage({ type: "cancel" });
    channel.close();
    opened.then((visible) => { if (visible) return OBR.modal.close(id); }).catch(console.error);
  };
  const onPageHide = () => { if (!finished) close(); };
  window.addEventListener("pagehide", onPageHide, { once: true });
  channel.onmessage = ({ data }) => {
    if (data.type === "ready" && !finished) {
      channel.postMessage({ type: "snapshot", ...snapshot(surface), width, height, ...position });
    } else if (data.type === "drawn" && !finished) {
      drawn = true;
      surface.style.opacity = "0";
      channel.postMessage({ type: "move", ...position });
      markDrawn(true);
    } else if (data.type === "cancel") {
      close();
    }
  };
  opened.then((visible) => { if (!visible) close(); }, close);
  return {
    move(next) {
      position = next;
      if (drawn) channel.postMessage({ type: "move", ...position });
    },
    async finish() {
      if (!drawn && !closed) {
        let timer;
        try {
          await Promise.race([drawing, new Promise((resolve) => { timer = setTimeout(resolve, 180); })]);
        } finally {
          clearTimeout(timer);
        }
      }
      if (!drawn || closed) {
        close();
        return;
      }
      finished = true;
      channel.postMessage({ type: "drop", ...position });
      return id;
    },
    close
  };
}

export function bindWindowDrag(OBR, heading, { geometry, commit, blocked = () => false, onError = console.error }) {
  const surface = heading.closest(".glass-panel") ?? document.body;
  let drag;
  let settling = false;
  const update = (current) => {
    if (!current.bounds) return;
    const { left, top, maxLeft, maxTop, width, height } = current.bounds;
    if (Math.hypot(current.dx, current.dy) < 4 && !current.started) return;
    current.started = true;
    current.position = {
      left: Math.max(0, Math.min(left + current.dx, maxLeft)),
      top: Math.max(0, Math.min(top + current.dy, maxTop))
    };
    if (current.bounds.visibleHeight) {
      current.position.visibleHeight = current.bounds.visibleHeight(current.position.top);
    }
    if (!current.released && !current.preview) current.preview = livePreview(OBR, surface, width, height, current.position);
    current.preview?.move(current.position);
  };
  const pointerLocation = (current, event) => {
    current.dx = event.screenX - current.x;
    current.dy = event.screenY - current.y;
  };
  heading.addEventListener("pointerdown", (event) => {
    if (drag || settling || blocked() || event.button !== 0 ||
      event.target.closest("button, a, input, select")) return;
    event.preventDefault();
    heading.setPointerCapture(event.pointerId);
    heading.classList.add("dragging");
    surface.classList.add("window-drag-active");
    const current = { id: event.pointerId, x: event.screenX, y: event.screenY, dx: 0, dy: 0 };
    drag = current;
    current.ready = geometry().then((bounds) => {
      current.bounds = bounds;
      if (drag === current) update(current);
    }).catch((error) => {
      if (drag === current) cancel();
      onError(error);
    });
  });
  heading.addEventListener("pointermove", (event) => {
    if (drag?.id !== event.pointerId) return;
    pointerLocation(drag, event);
    update(drag);
  });
  function cancel(event) {
    if (!drag || (event && drag.id !== event.pointerId)) return;
    drag.preview?.close();
    drag = undefined;
    heading.classList.remove("dragging");
    surface.classList.remove("window-drag-active");
  }
  heading.addEventListener("pointercancel", cancel);
  heading.addEventListener("lostpointercapture", cancel);
  heading.addEventListener("pointerup", async (event) => {
    if (drag?.id !== event.pointerId) return;
    const current = drag;
    drag = undefined;
    heading.classList.remove("dragging");
    surface.classList.remove("window-drag-active");
    settling = true;
    current.released = true;
    pointerLocation(current, event);
    try {
      await current.ready;
      update(current);
      const pos = current.position;
      if (!pos || (pos.left === current.bounds.left && pos.top === current.bounds.top)) {
        current.preview?.close();
        return;
      }
      const id = await current.preview?.finish();
      await commit(pos, current.bounds, id);
    } catch (error) {
      current.preview?.close();
      onError(error);
    } finally {
      settling = false;
    }
  });
}

export function attachDragPreview(options, id) {
  if (!id) return options;
  const url = new URL(options.url);
  url.searchParams.set("dragPreview", id);
  return { ...options, url: url.href };
}

export function reportDragDestination(params) {
  const id = params.get("dragPreview");
  if (!id || typeof BroadcastChannel === "undefined") return;
  const channel = previewChannel(id);
  requestAnimationFrame(() => requestAnimationFrame(() => {
    channel.postMessage({ type: "arrived" });
    channel.close();
  }));
}
