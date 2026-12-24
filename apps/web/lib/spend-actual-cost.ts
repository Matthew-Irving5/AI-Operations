// Call costs are stored as numeric(12,6). Keep meaningful sub-cent digits
// visible while retaining at least two currency decimal places.
export function formatCallCost(value: number): string {
  const [whole = '0', fraction = ''] = value.toFixed(6).split('.');
  return '$' + whole + '.' + fraction.replace(/0+$/, '').padEnd(2, '0');
}

export function formatActualCost(value: number | null): string {
  return value === null ? 'Not reconciled' : formatCallCost(value);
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
