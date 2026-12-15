import { clamp, mean, median, round, theilSen, weightedMean, weightedQuantile } from '../stats';

describe('stats', () => {
  test('mean and median of nothing are null, not NaN', () => {
    expect(mean([])).toBeNull();
    expect(median([])).toBeNull();
    expect(weightedMean([], [])).toBeNull();
    expect(weightedQuantile([], [], 0.5)).toBeNull();
  });

  test('median handles odd and even counts and does not reorder the input', () => {
    const values = [5, 1, 3];
    expect(median(values)).toBe(3);
    expect(values).toEqual([5, 1, 3]);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });

  test('weighted mean counts each value by its seconds', () => {
    expect(weightedMean([170, 160], [9, 1])).toBe(169);
    expect(weightedMean([170, 160], [0, 0])).toBeNull();
  });

  test('weighted quantile: a value that stood for most of the time is the median', () => {
    expect(weightedQuantile([150, 170, 190], [1, 8, 1], 0.5)).toBe(170);
    expect(weightedQuantile([150, 170, 190], [1, 8, 1], 0.05)).toBe(150);
    expect(weightedQuantile([150, 170, 190], [1, 8, 1], 0.95)).toBe(190);
    expect(weightedQuantile([150, 170], [1, 1], 0)).toBe(150);
    expect(weightedQuantile([150, 170], [1, 1], 1)).toBe(170);
  });

  test('Theil–Sen finds the exact slope of a straight line', () => {
    const xs = [0, 1, 2, 3, 4, 5];
    const fit = theilSen(xs, xs.map((x) => 10 - 2 * x));
    expect(fit?.slope).toBeCloseTo(-2, 10);
    expect(fit?.slopeLow).toBeCloseTo(-2, 10);
    expect(fit?.slopeHigh).toBeCloseTo(-2, 10);
  });

  test('Theil–Sen ignores one wild point that would drag an ordinary line', () => {
    const xs = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
    const ys = xs.map((x) => 100 + x);
    ys[4] = 0; // one stoplight
    expect(theilSen(xs, ys)?.slope).toBeCloseTo(1, 10);
  });

  test('Theil–Sen needs at least 3 points at different times', () => {
    expect(theilSen([0, 1], [1, 2])).toBeNull();
    expect(theilSen([3, 3, 3, 3], [1, 2, 3, 4])).toBeNull();
  });

  test('round never gives minus zero; clamp keeps a value in range', () => {
    expect(Object.is(round(-0.01), 0)).toBe(true);
    expect(round(1.26)).toBe(1.3);
    expect(round(1.234, 2)).toBe(1.23);
    expect(clamp(5, 0, 3)).toBe(3);
    expect(clamp(-1, 0, 3)).toBe(0);
  });
});
