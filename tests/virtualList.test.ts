import { describe, expect, it } from 'vitest';
import { computeVirtualRange } from '../src/lib/virtualList';

describe('computeVirtualRange', () => {
  it('returns an empty range when itemCount is 0 or negative', () => {
    expect(
      computeVirtualRange({
        itemCount: 0,
        itemHeight: 76,
        scrollTop: 0,
        viewportHeight: 600,
        overscan: 6,
      })
    ).toEqual({
      startIndex: 0,
      endIndex: 0,
      totalHeight: 0,
      topSpacerHeight: 0,
      bottomSpacerHeight: 0,
    });

    expect(
      computeVirtualRange({
        itemCount: -5,
        itemHeight: 76,
        scrollTop: 120,
        viewportHeight: 600,
      })
    ).toEqual({
      startIndex: 0,
      endIndex: 0,
      totalHeight: 0,
      topSpacerHeight: 0,
      bottomSpacerHeight: 0,
    });
  });

  it('renders all items with zero spacers when list is shorter than the viewport', () => {
    const r = computeVirtualRange({
      itemCount: 5,
      itemHeight: 76,
      scrollTop: 0,
      viewportHeight: 600,
      overscan: 6,
    });

    expect(r.startIndex).toBe(0);
    expect(r.endIndex).toBe(5);
    expect(r.totalHeight).toBe(5 * 76);
    expect(r.topSpacerHeight).toBe(0);
    expect(r.bottomSpacerHeight).toBe(0);
  });

  it('computes exact middle slice and preserves totalHeight invariant when scrolled', () => {
    const itemCount = 1000;
    const itemHeight = 76;
    const viewportHeight = 608; // exactly 8 rows
    const scrollTop = 500 * itemHeight; // row 500 at top
    const overscan = 6;

    const r = computeVirtualRange({
      itemCount,
      itemHeight,
      scrollTop,
      viewportHeight,
      overscan,
    });

    expect(r.startIndex).toBe(494);
    expect(r.endIndex).toBe(514); // 500 + 8 + 6
    expect(r.endIndex - r.startIndex).toBe(20);
    expect(r.totalHeight).toBe(76_000);
    expect(r.topSpacerHeight).toBe(494 * 76);
    expect(r.bottomSpacerHeight).toBe((1000 - 514) * 76);
    expect(r.topSpacerHeight + (r.endIndex - r.startIndex) * itemHeight + r.bottomSpacerHeight).toBe(
      r.totalHeight
    );
  });

  it('clamps cleanly at the bottom edge and when scrollTop overshoots after list shrinks', () => {
    const bottom = computeVirtualRange({
      itemCount: 150,
      itemHeight: 76,
      scrollTop: 150 * 76 - 600,
      viewportHeight: 600,
      overscan: 6,
    });

    expect(bottom.endIndex).toBe(150);
    expect(bottom.bottomSpacerHeight).toBe(0);
    expect(bottom.startIndex).toBeGreaterThan(130);
    expect(
      bottom.topSpacerHeight + (bottom.endIndex - bottom.startIndex) * 76 + bottom.bottomSpacerHeight
    ).toBe(bottom.totalHeight);

    // List shrinks from 150 items down to 12 while old scrollTop is still high
    const shrunk = computeVirtualRange({
      itemCount: 12,
      itemHeight: 76,
      scrollTop: 10_000,
      viewportHeight: 600,
      overscan: 4,
    });

    expect(shrunk.startIndex).toBe(0);
    expect(shrunk.endIndex).toBe(12);
    expect(shrunk.totalHeight).toBe(12 * 76);
    expect(shrunk.topSpacerHeight).toBe(0);
    expect(shrunk.bottomSpacerHeight).toBe(0);
  });

  it('adapts mounted slice dynamically when viewport resizes', () => {
    const small = computeVirtualRange({
      itemCount: 500,
      itemHeight: 64,
      scrollTop: 0,
      viewportHeight: 340,
      overscan: 4,
    });
    const large = computeVirtualRange({
      itemCount: 500,
      itemHeight: 64,
      scrollTop: 0,
      viewportHeight: 960,
      overscan: 4,
    });

    expect(small.startIndex).toBe(0);
    expect(small.endIndex).toBe(10); // ceil(340/64) = 6, + 4 overscan
    expect(large.startIndex).toBe(0);
    expect(large.endIndex).toBe(19); // ceil(960/64) = 15, + 4 overscan
    expect(large.endIndex).toBeGreaterThan(small.endIndex);
    expect(small.totalHeight).toBe(large.totalHeight);
  });

  it('bounds mounted rows tightly for a huge 5,000-item list across top, middle, and bottom', () => {
    const itemCount = 5000;
    const itemHeight = 76;
    const viewportHeight = 600;
    const overscan = 6;

    for (const scrollTop of [0, 120_000, 250_000, itemCount * itemHeight]) {
      const r = computeVirtualRange({
        itemCount,
        itemHeight,
        scrollTop,
        viewportHeight,
        overscan,
      });
      const mounted = r.endIndex - r.startIndex;
      expect(mounted).toBeGreaterThan(0);
      expect(mounted).toBeLessThanOrEqual(21); // ceil(600/76)=8 + 1 + 2*6 = 21 max
      expect(r.startIndex).toBeGreaterThanOrEqual(0);
      expect(r.endIndex).toBeLessThanOrEqual(itemCount);
      expect(r.topSpacerHeight + mounted * itemHeight + r.bottomSpacerHeight).toBe(
        itemCount * itemHeight
      );
    }
  });

  it('handles zero viewport height gracefully with and without overscan', () => {
    const withOverscan = computeVirtualRange({
      itemCount: 100,
      itemHeight: 64,
      scrollTop: 0,
      viewportHeight: 0,
      overscan: 4,
    });
    expect(withOverscan.startIndex).toBe(0);
    expect(withOverscan.endIndex).toBe(4);
    expect(withOverscan.topSpacerHeight + 4 * 64 + withOverscan.bottomSpacerHeight).toBe(6400);

    const noOverscan = computeVirtualRange({
      itemCount: 100,
      itemHeight: 64,
      scrollTop: 0,
      viewportHeight: 0,
      overscan: 0,
    });
    expect(noOverscan.startIndex).toBe(0);
    expect(noOverscan.endIndex).toBe(0);
    expect(noOverscan.bottomSpacerHeight).toBe(6400);
  });
});
