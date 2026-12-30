import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { watchIdle } from "../idle-timer";

const MIN = 60_000;

/** One browser tab: its own window events, sharing localStorage with the others. */
function openTab() {
  const target = new EventTarget();
  vi.stubGlobal("window", target);
  const onIdle = vi.fn();
  const stop = watchIdle(30 * MIN, onIdle);
  return { onIdle, stop, use: () => target.dispatchEvent(new Event("keydown")) };
}

beforeEach(() => {
  vi.useFakeTimers();
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("signs out after 30 minutes without input, and input starts the wait again", () => {
  const tab = openTab();
  vi.advanceTimersByTime(20 * MIN);
  tab.use();
  vi.advanceTimersByTime(29 * MIN);
  expect(tab.onIdle).not.toHaveBeenCalled();
  vi.advanceTimersByTime(MIN);
  expect(tab.onIdle).toHaveBeenCalledOnce();
});

it("a forgotten tab waits for the tab in use", () => {
  const forgotten = openTab();
  const used = openTab();
  for (let i = 0; i < 6; i++) {
    vi.advanceTimersByTime(10 * MIN);
    used.use();
  }
  expect(forgotten.onIdle).not.toHaveBeenCalled();
  vi.advanceTimersByTime(30 * MIN);
  expect(forgotten.onIdle).toHaveBeenCalledOnce();
  expect(used.onIdle).toHaveBeenCalledOnce();
});

it("still works when storage is blocked", () => {
  vi.stubGlobal("localStorage", {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
  });
  const tab = openTab();
  vi.advanceTimersByTime(30 * MIN);
  expect(tab.onIdle).toHaveBeenCalledOnce();
});
