import { autoScrollSpeed } from './geometry';

// Scrolls the editor's scroll container while a drag or marquee pointer sits near its top/bottom edge. REA §9-2 자동 스크롤

/** Nearest scrolling ancestor, or null for the page itself (body/html scroll with the window). */
export function scrollParent(element: Element | null): HTMLElement | null {
  for (let el = element?.parentElement ?? null; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
    const { overflowY } = getComputedStyle(el);
    if ((overflowY === 'auto' || overflowY === 'scroll') && el.scrollHeight > el.clientHeight) return el;
  }
  return null; // window
}

export type AutoScroller = { move(x: number, y: number): void; stop(): void };

/** `onScroll` runs after each scroll step (the pointer stays still while the content moves under it). */
export function createAutoScroller(from: Element, onScroll: () => void): AutoScroller {
  const container = scrollParent(from);
  let pointerY: number | null = null, frame = 0, last = 0;
  const bounds = () => {
    if (container) { const rect = container.getBoundingClientRect(); return { top: rect.top, bottom: rect.bottom }; }
    return { top: 0, bottom: window.innerHeight };
  };
  const step = (time: number) => {
    frame = 0;
    if (pointerY === null) return;
    const { top, bottom } = bounds();
    const up = autoScrollSpeed(pointerY - top), down = autoScrollSpeed(bottom - pointerY);
    const speed = down > 0 ? down : -up;
    const dt = last ? Math.min(0.05, (time - last) / 1000) : 1 / 60;
    last = time;
    if (!speed) { last = 0; return; }
    const before = container ? container.scrollTop : window.scrollY;
    if (container) container.scrollTop += speed * dt; else window.scrollBy(0, speed * dt);
    if ((container ? container.scrollTop : window.scrollY) !== before) onScroll();
    frame = requestAnimationFrame(step);
  };
  return {
    move(_x, y) {
      pointerY = y;
      if (!frame) frame = requestAnimationFrame(step);
    },
    stop() {
      pointerY = null;
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      last = 0;
    },
  };
}
