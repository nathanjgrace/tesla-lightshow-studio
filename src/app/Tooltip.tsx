// One tooltip for the whole app. Any element with `data-tip="Text (Key)"`
// gets a styled tooltip after a short hover or on keyboard focus; a trailing
// "(…)" is shown as a key hint. `data-tip-at="pointer"` anchors it to the
// pointer instead of the element (for the timeline canvas, whose tip changes
// with what's under the pointer).

import { useEffect, useLayoutEffect, useRef, useState } from 'react';

const SHOW_DELAY_MS = 450;
/** Moving from one control to the next shows its tip at once. */
const WARM_MS = 400;

interface Tip {
  text: string;
  keys?: string;
  rect: { left: number; right: number; top: number; bottom: number };
  below: boolean;
}

function parse(raw: string): { text: string; keys?: string } {
  const m = /^(.*\S)\s*\(([^()]{1,24})\)$/s.exec(raw);
  return m ? { text: m[1]!, keys: m[2]! } : { text: raw };
}

export function Tooltips() {
  const [tip, setTip] = useState<Tip>();
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>();

  useEffect(() => {
    let timer = 0;
    let lastHidden = 0;
    let current: Element | undefined;
    let pointer = { x: 0, y: 0 };
    const hide = () => {
      window.clearTimeout(timer);
      if (current) lastHidden = performance.now();
      current = undefined;
      setTip(undefined);
    };
    const show = (el: Element, focus: boolean) => {
      const raw = el.getAttribute('data-tip');
      if (!raw) return setTip(undefined);
      const atPointer = !focus && el.getAttribute('data-tip-at') === 'pointer';
      const r = el.getBoundingClientRect();
      const rect = atPointer ? { left: pointer.x, right: pointer.x, top: pointer.y - 4, bottom: pointer.y + 18 } : r;
      setTip({ ...parse(raw), rect, below: el.getAttribute('data-tip-side') !== 'top' });
    };
    const arm = (el: Element, focus: boolean) => {
      if (el === current) return;
      window.clearTimeout(timer);
      current = el;
      setTip(undefined);
      const delay = performance.now() - lastHidden < WARM_MS ? 60 : SHOW_DELAY_MS;
      timer = window.setTimeout(() => current === el && document.contains(el) && show(el, focus), delay);
    };
    const onOver = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      const el = (e.target as Element | null)?.closest?.('[data-tip]');
      if (el) arm(el, false);
      else if (current) hide();
    };
    const onMove = (e: PointerEvent) => {
      pointer = { x: e.clientX, y: e.clientY };
      // A canvas changes its tip as the pointer moves: show it once the pointer rests.
      const el = current;
      if (!el || el.getAttribute('data-tip-at') !== 'pointer') return;
      setTip(undefined);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => current === el && show(el, false), SHOW_DELAY_MS);
    };
    const onFocus = (e: FocusEvent) => {
      const el = (e.target as Element | null)?.closest?.('[data-tip]');
      // Only for keyboard focus: a click already shows what the button does.
      if (el && (e.target as Element).matches(':focus-visible')) arm(el, true);
    };
    document.addEventListener('pointerover', onOver);
    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerdown', hide, true);
    document.addEventListener('keydown', hide, true);
    document.addEventListener('focusin', onFocus);
    document.addEventListener('focusout', hide);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('blur', hide);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('pointerover', onOver);
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerdown', hide, true);
      document.removeEventListener('keydown', hide, true);
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('focusout', hide);
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('blur', hide);
    };
  }, []);

  // Place it once its size is known: centered on the target, kept on screen.
  useLayoutEffect(() => {
    const el = box.current;
    if (!tip || !el) return setPos(undefined);
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const cx = (tip.rect.left + tip.rect.right) / 2;
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, cx - w / 2));
    const below = tip.below ? tip.rect.bottom + 8 + h <= window.innerHeight - 4 : tip.rect.top - 8 - h < 4;
    setPos({ left, top: below ? tip.rect.bottom + 8 : tip.rect.top - 8 - h });
  }, [tip]);

  if (!tip) return null;
  return (
    <div ref={box} className={`tooltip${pos ? ' shown' : ''}`} role="tooltip" style={pos ?? { left: 0, top: 0 }}>
      <span>{tip.text}</span>
      {tip.keys && <kbd>{tip.keys}</kbd>}
    </div>
  );
}
