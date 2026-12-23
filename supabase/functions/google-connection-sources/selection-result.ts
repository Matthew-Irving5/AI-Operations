import { z } from "https://esm.sh/zod@4.6.6";

const resultSchema = z.object({
  status: z.literal("updated"),
  connection_id: z.string().uuid(),
  configuration: z.object({
    selected_calendar_ids: z.array(z.string()),
    selected_drive_file_ids: z.array(z.string()),
  }),
});

export function confirmedSelection(
  outcome: unknown,
  connectionId: string,
  expected: {
    selected_calendar_ids: string[];
    selected_drive_file_ids: string[];
  },
) {
  const parsed = resultSchema.safeParse(outcome);
  if (!parsed.success || parsed.data.connection_id !== connectionId) {
    return null;
  }
  const configuration = parsed.data.configuration;
  const matches = (actual: string[], requested: string[]) =>
    actual.length === requested.length &&
    actual.every((id, index) => id === requested[index]);
  if (
    !matches(
      configuration.selected_calendar_ids,
      expected.selected_calendar_ids,
    ) ||
    !matches(
      configuration.selected_drive_file_ids,
      expected.selected_drive_file_ids,
    )
  ) return null;
  return configuration;
}
