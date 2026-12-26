import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

export interface VirtualRangeInput {
  itemCount: number;
  itemHeight: number;
  scrollTop: number;
  viewportHeight: number;
  overscan?: number;
}

export interface VirtualRange {
  startIndex: number;
  endIndex: number;
  totalHeight: number;
  topSpacerHeight: number;
  bottomSpacerHeight: number;
}

/**
 * Pure O(1) virtual window slice computation for fixed-height rows.
 * Invariant: topSpacerHeight + (endIndex - startIndex) * itemHeight + bottomSpacerHeight === totalHeight.
 */
export function computeVirtualRange(input: VirtualRangeInput): VirtualRange {
  const itemCount = Math.max(0, Math.floor(Number.isFinite(input.itemCount) ? input.itemCount : 0));
  const itemHeight =
    Number.isFinite(input.itemHeight) && input.itemHeight > 0 ? input.itemHeight : 0;

  if (itemCount === 0 || itemHeight === 0) {
    return {
      startIndex: 0,
      endIndex: 0,
      totalHeight: 0,
      topSpacerHeight: 0,
      bottomSpacerHeight: 0,
    };
  }

  const overscan = Math.max(
    0,
    Math.floor(input.overscan !== undefined && Number.isFinite(input.overscan) ? input.overscan : 6)
  );
  const safeViewport =
    Number.isFinite(input.viewportHeight) && input.viewportHeight > 0 ? input.viewportHeight : 0;
  const totalHeight = itemCount * itemHeight;
  const maxScrollTop = Math.max(0, totalHeight - safeViewport);
  const clampedScrollTop = Number.isFinite(input.scrollTop)
    ? Math.max(0, Math.min(input.scrollTop, maxScrollTop))
    : 0;

  let startIndex: number;
  let endIndex: number;

  if (safeViewport === 0) {
    if (overscan === 0) {
      return {
        startIndex: 0,
        endIndex: 0,
        totalHeight,
        topSpacerHeight: 0,
        bottomSpacerHeight: totalHeight,
      };
    }
    const firstVisible = Math.floor(clampedScrollTop / itemHeight);
    startIndex = Math.max(0, firstVisible - overscan);
    endIndex = Math.min(itemCount, firstVisible + overscan);
  } else {
    const firstVisible = Math.floor(clampedScrollTop / itemHeight);
    const lastVisibleExclusive = Math.ceil((clampedScrollTop + safeViewport) / itemHeight);
    startIndex = Math.max(0, firstVisible - overscan);
    endIndex = Math.min(itemCount, lastVisibleExclusive + overscan);
  }

  const topSpacerHeight = startIndex * itemHeight;
  const bottomSpacerHeight = Math.max(0, (itemCount - endIndex) * itemHeight);

  return {
    startIndex,
    endIndex,
    totalHeight,
    topSpacerHeight,
    bottomSpacerHeight,
  };
}

export interface UseVirtualWindowOptions {
  itemCount: number;
  itemHeight: number;
  overscan?: number;
  defaultViewportHeight?: number;
}

export interface UseVirtualWindowResult {
  scrollRef: (node: HTMLDivElement | null) => void;
  range: VirtualRange;
  resetScroll: () => void;
}

/**
 * Self-contained fixed-row-height virtual window hook using a callback ref + ResizeObserver.
 * Coalesces scroll updates via rAF and skips React state updates when the visible row slice is unchanged.
 */
export function useVirtualWindow({
  itemCount,
  itemHeight,
  overscan = 6,
  defaultViewportHeight = 600,
}: UseVirtualWindowOptions): UseVirtualWindowResult {
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(defaultViewportHeight);

  const range = useMemo(
    () =>
      computeVirtualRange({
        itemCount,
        itemHeight,
        scrollTop,
        viewportHeight,
        overscan,
      }),
    [itemCount, itemHeight, scrollTop, viewportHeight, overscan]
  );

  const latestRef = useRef({
    itemCount,
    itemHeight,
    overscan,
    viewportHeight,
    startIndex: range.startIndex,
    endIndex: range.endIndex,
  });
  latestRef.current.itemCount = itemCount;
  latestRef.current.itemHeight = itemHeight;
  latestRef.current.overscan = overscan;
  latestRef.current.viewportHeight = viewportHeight;
  latestRef.current.startIndex = range.startIndex;
  latestRef.current.endIndex = range.endIndex;

  const scrollRef = useCallback((node: HTMLDivElement | null) => {
    setScrollEl(node);
  }, []);

  const resetScroll = useCallback(() => {
    if (scrollEl) {
      scrollEl.scrollTop = 0;
    }
    setScrollTop(0);
  }, [scrollEl]);

  useEffect(() => {
    if (!scrollEl) return;

    const measureHeight = () => {
      const nextHeight = scrollEl.clientHeight;
      if (nextHeight > 0) {
        setViewportHeight((prev) => (prev === nextHeight ? prev : nextHeight));
      }
    };

    measureHeight();
    if (scrollEl.scrollTop !== 0) {
      setScrollTop(scrollEl.scrollTop);
    }

    let rafId: number | null = null;
    const onScroll = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        const nextTop = scrollEl.scrollTop;
        const cur = latestRef.current;
        const nextRange = computeVirtualRange({
          itemCount: cur.itemCount,
          itemHeight: cur.itemHeight,
          scrollTop: nextTop,
          viewportHeight: cur.viewportHeight,
          overscan: cur.overscan,
        });
        if (nextRange.startIndex !== cur.startIndex || nextRange.endIndex !== cur.endIndex) {
          setScrollTop(nextTop);
        }
      });
    };

    scrollEl.addEventListener('scroll', onScroll, { passive: true });

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(measureHeight);
      ro.observe(scrollEl);
    }

    return () => {
      scrollEl.removeEventListener('scroll', onScroll);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      if (ro) ro.disconnect();
    };
  }, [scrollEl]);

  return { scrollRef, range, resetScroll };
}
