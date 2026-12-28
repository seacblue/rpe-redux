/** Pure heatmap intensity classification for the Welcome page activity grid. */

/** Return an interpolated percentile from an ascending, non-empty value list. */
function percentile(values: readonly number[], fraction: number): number {
  const position = (values.length - 1) * fraction;
  const lowerIndex = Math.floor(position);
  const upperIndex = Math.ceil(position);
  const weight = position - lowerIndex;
  return values[lowerIndex] + (values[upperIndex] - values[lowerIndex]) * weight;
}

/**
 * Classify daily scores into level 0 for no activity and levels 1–4 by P25,
 * P50, and P75 of the non-zero scores. The highest non-zero score is always
 * level 4 so a single active day still has a visible intensity.
 */
export function classifyActivityLevels(scores: readonly number[]): number[] {
  const positiveScores = scores.filter((score) => score > 0).sort((left, right) => left - right);
  if (positiveScores.length === 0) {
    return scores.map(() => 0);
  }

  const p25 = percentile(positiveScores, 0.25);
  const p50 = percentile(positiveScores, 0.5);
  const p75 = percentile(positiveScores, 0.75);
  const maxScore = positiveScores[positiveScores.length - 1];

  return scores.map((score) => {
    if (score <= 0) {
      return 0;
    }
    if (score === maxScore || score > p75) {
      return 4;
    }
    if (score > p50) {
      return 3;
    }
    if (score > p25) {
      return 2;
    }
    return 1;
  });
}
