const KEY = "biztrack:last-active";
const EVENTS = ["pointerdown", "keydown", "scroll", "touchstart"] as const;
/** Scrolling fires constantly; other tabs don't need to know more often than this. */
const SHARE_EVERY_MS = 1_000;

/**
 * Call `onIdle` after `ms` without input in any tab of this browser. All tabs share one
 * session, so a forgotten tab must not sign out the one being used.
 * Returns a function that stops watching.
 */
export function watchIdle(ms: number, onIdle: () => void): () => void {
  let last = 0;
  let timer: ReturnType<typeof setTimeout>;

  const lastInAnyTab = () => {
    try {
      const shared = Number(localStorage.getItem(KEY)) || 0;
      // a time in the future means the clock was changed: ignore it
      return shared > Date.now() ? last : Math.max(last, shared);
    } catch {
      return last; // storage blocked: this tab only
    }
  };
  const check = () => {
    const left = lastInAnyTab() + ms - Date.now();
    if (left <= 0) onIdle();
    else timer = setTimeout(check, left);
  };
  const active = () => {
    const now = Date.now();
    if (Math.abs(now - last) < SHARE_EVERY_MS) return;
    last = now;
    try {
      localStorage.setItem(KEY, String(now));
    } catch {
      // storage blocked: this tab only
    }
  };

  active();
  timer = setTimeout(check, ms);
  for (const e of EVENTS) window.addEventListener(e, active, { passive: true });
  return () => {
    clearTimeout(timer);
    for (const e of EVENTS) window.removeEventListener(e, active);
  };
}
