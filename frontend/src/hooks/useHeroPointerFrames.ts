import { useEffect, type RefObject } from 'react';

/** Run pointer-driven frames only while the hero is visible and motion is enabled. */
export function useHeroPointerFrames(
  target: RefObject<HTMLElement>,
  enabled: boolean,
  onFrame: () => boolean,
) {
  useEffect(() => {
    if (!enabled) return;
    let frame = 0;
    let visible = false;
    const tick = () => {
      frame = 0;
      if (visible && !document.hidden && onFrame()) frame = window.requestAnimationFrame(tick);
    };
    const wake = () => {
      if (visible && !document.hidden && !frame) frame = window.requestAnimationFrame(tick);
    };
    const updateVisibility = () => {
      const rect = target.current?.getBoundingClientRect();
      visible = Boolean(rect && rect.bottom > 0 && rect.top < window.innerHeight);
      if (!visible || document.hidden) {
        if (frame) window.cancelAnimationFrame(frame);
        frame = 0;
      } else {
        wake();
      }
    };
    updateVisibility();
    window.addEventListener('mousemove', wake, { passive: true });
    window.addEventListener('touchmove', wake, { passive: true });
    window.addEventListener('touchend', wake, { passive: true });
    document.addEventListener('mouseleave', wake);
    window.addEventListener('scroll', updateVisibility, { passive: true });
    window.addEventListener('resize', updateVisibility);
    document.addEventListener('visibilitychange', updateVisibility);
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      window.removeEventListener('mousemove', wake);
      window.removeEventListener('touchmove', wake);
      window.removeEventListener('touchend', wake);
      document.removeEventListener('mouseleave', wake);
      window.removeEventListener('scroll', updateVisibility);
      window.removeEventListener('resize', updateVisibility);
      document.removeEventListener('visibilitychange', updateVisibility);
    };
  }, [target, enabled, onFrame]);
}
