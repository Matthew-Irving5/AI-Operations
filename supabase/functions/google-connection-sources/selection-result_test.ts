import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { confirmedSelection } from "./selection-result.ts";

const connectionId = "123e4567-e89b-42d3-a456-426614174000";
const configuration = {
  selected_calendar_ids: ["calendar"],
  selected_drive_file_ids: ["file_A"],
};
const success = {
  status: "updated",
  connection_id: connectionId,
  configuration,
};

Deno.test("selection success confirms the requested connection and exact IDs", () => {
  assertEquals(
    confirmedSelection(success, connectionId, configuration),
    configuration,
  );
  for (
    const outcome of [
      null,
      { status: "updated", configuration },
      { ...success, connection_id: "123e4567-e89b-42d3-a456-426614174001" },
      { ...success, configuration: undefined },
      {
        ...success,
        configuration: { ...configuration, selected_drive_file_ids: ["other"] },
      },
      {
        ...success,
        configuration: { ...configuration, selected_calendar_ids: [] },
      },
      { ...success, status: "failed" },
    ]
  ) {
    assertEquals(
      confirmedSelection(outcome, connectionId, configuration),
      null,
    );
  }
});
