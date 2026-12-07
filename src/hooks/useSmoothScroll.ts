import { useCallback, useEffect, useRef, useState } from 'react';
import Lenis from 'lenis';

/**
 * Premium, buttery scrolling for the app's own scroll containers.
 *
 * The app locks `html`/`body` to the viewport and scrolls inside layout panels,
 * which means the browser's default wheel handling feels steppy and jittery.
 * Lenis interpolates wheel input so every scroll eases in and out instead.
 *
 * Usage:
 *   const scroller = useSmoothScroll({ resetKey: location.pathname });
 *   <div ref={scroller.containerRef}> <div ref={scroller.contentRef}> ... </div> </div>
 *
 * - Attach `containerRef` to the element that actually scrolls
 *   (it needs `overflow-y: auto`) and `contentRef` to its only child.
 * - `resetKey` snaps the panel back to the top whenever it changes, so route
 *   changes never inherit the previous page's scroll offset.
 * - Nested scroll areas (modals, drawers, long lists) are detected and smoothed
 *   on demand by Lenis itself, so no extra wiring is required.
 * - Touch scrolling stays native (syncTouch is off) so mobile and the Capacitor
 *   builds keep their platform momentum.
 * - `prefers-reduced-motion` turns the wheel smoothing off entirely; Lenis only
 *   honours it for programmatic scrolls, not for wheel input.
 *
 * Returns refs plus a `scrollToTop` helper for programmatic jumps.
 */
export type UseSmoothScrollOptions = {
  /** Changing this value snaps the container back to the top. */
  resetKey?: string | number;
  /** Smooth wheel scrolling inside nested scrollers (modals, drawers, lists). */
  smoothNested?: boolean;
  /**
   * Interpolation strength. Higher feels tighter; the per-frame progress is
   * `1 - e^(-lerp)`, so 1 covers ~63% and values above 1 are fine.
   */
  lerp?: number;
  /** Extra pixels added to the wheel delta. 1 keeps 1:1 physical distance. */
  wheelMultiplier?: number;
  /** Let Lenis animate in-page `#anchor` clicks instead of jumping. */
  anchors?: boolean;
};

/**
 * Lenis damps with `1 - e^(-lerp)` each frame, so the documented maximum of 1
 * still only covers 63% of the remaining distance on the first frame. 1.6
 * covers ~80%, which reads as instant, and the two or three residual frames
 * (~50ms at 60fps) still soften the raw 100px wheel step. Continuous gestures
 * keep accumulating into the target, so long flicks stay smooth.
 */
const DEFAULT_LERP = 1.6;

export default function useSmoothScroll<T extends HTMLElement = HTMLDivElement>({
  resetKey,
  smoothNested = true,
  lerp = DEFAULT_LERP,
  wheelMultiplier = 1,
  anchors = false,
}: UseSmoothScrollOptions = {}) {
  const containerRef = useRef<T | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const lenisRef = useRef<Lenis | null>(null);

  // Lenis only skips animation for programmatic scrolls under reduced motion,
  // so wheel smoothing is switched off here instead.
  const [reduceMotion, setReduceMotion] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );

  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setReduceMotion(query.matches);
    query.addEventListener?.('change', sync);
    return () => query.removeEventListener?.('change', sync);
  }, []);

  useEffect(() => {
    const wrapper = containerRef.current;
    if (!wrapper) return;

    const content = contentRef.current ?? (wrapper.firstElementChild as HTMLElement | null) ?? wrapper;

    const instance = new Lenis({
      wrapper,
      content,
      eventsTarget: wrapper,
      // Wheel input glides; touch input keeps the platform's own momentum.
      smoothWheel: !reduceMotion,
      syncTouch: false,
      lerp,
      wheelMultiplier,
      autoResize: true,
      autoRaf: true,
      anchors,
      // Modals, drawers and inner lists are smoothed only when the user
      // actually scrolls them, which keeps idle frames free.
      allowNestedScroll: smoothNested ? 'smooth' : false,
      // Never keep animating toward a target after a route has changed.
      stopInertiaOnNavigate: true,
    });

    lenisRef.current = instance;

    return () => {
      instance.destroy();
      lenisRef.current = null;
    };
  }, [anchors, lerp, reduceMotion, wheelMultiplier, smoothNested]);

  const scrollToTop = useCallback((immediate = true) => {
    const wrapper = containerRef.current;
    const lenis = lenisRef.current;

    if (lenis) {
      lenis.scrollTo(0, { immediate, force: true, programmatic: true });
    }
    if (wrapper && immediate) {
      wrapper.scrollTop = 0;
    }
  }, []);

  // Reset on navigation so a fresh page always starts at the top.
  useEffect(() => {
    if (resetKey === undefined) return;

    const wrapper = containerRef.current;
    const lenis = lenisRef.current;
    if (!wrapper) return;

    if (lenis) {
      lenis.scrollTo(0, { immediate: true, force: true, programmatic: true });
      // The previous page's content height is gone; remeasure the new one.
      lenis.resize();
    }
    wrapper.scrollTop = 0;
  }, [resetKey]);

  return { containerRef, contentRef, lenisRef, scrollToTop };
}
