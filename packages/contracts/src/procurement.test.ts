import { describe, expect, it } from 'vitest';
import { procurementRequirementSchema } from './procurement.ts';

const hard = { kind: 'hard', id: 'battery-life_1', label: 'Battery life' };
const preference = { ...hard, kind: 'preference' };

describe('procurement requirements', () => {
  it('trims a hard requirement label before checking length', () => {
    const label = 'x'.repeat(300);
    expect(procurementRequirementSchema.parse({ ...hard, label: ` ${label} ` })).toEqual({
      ...hard,
      label,
    });
  });

  it.each([1, 100])('accepts preference weight %i', (weight) => {
    const input = { ...preference, weight };
    expect(procurementRequirementSchema.parse(input)).toEqual(input);
  });

  it.each([
    { ...hard, weight: 1 },
    preference,
    { ...preference, weight: 1.5 },
    { ...preference, weight: 0 },
    { ...preference, weight: 101 },
    { ...hard, id: '_invalid' },
    { ...hard, id: 'Invalid' },
    { ...hard, id: 'x'.repeat(65) },
    { ...hard, label: '  ' },
    { ...hard, label: 'x'.repeat(301) },
    { ...hard, extra: true },
    { ...preference, weight: 50, extra: true },
    { ...hard, kind: 'unknown' },
  ])('rejects invalid input %#', (input) => {
    expect(procurementRequirementSchema.safeParse(input).success).toBe(false);
  });
});
