export function formatActualCost(value: number | null): string {
  return value === null ? 'Not reconciled' : `$${value.toFixed(2)}`;
}

export function actualCostSeries(points: ReadonlyArray<{ actual: number | null }>) {
  return {
    name: 'Actual',
    type: 'line' as const,
    smooth: true,
    connectNulls: false,
    data: points.map((point) => point.actual),
  };
}
