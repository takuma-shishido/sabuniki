import { describe, expect, it } from "vitest";
import { formatDiaryDate } from "./formatDiaryDate";

describe("formatDiaryDate", () => {
  it("年ありの日付を正しく表示する", () => {
    const { dateText, weekdayText } = formatDiaryDate("2026-12-14", true);

    expect(dateText + weekdayText).toBe("2026年12月14日（月）");
  });

  it("年なしの日付を正しく表示する", () => {
    const { dateText, weekdayText } = formatDiaryDate("2026-12-14");

    expect(dateText + weekdayText).toBe("12月14日（月）");
  });

  it("月末の日付と曜日を正しく表示する", () => {
    const { dateText, weekdayText } = formatDiaryDate("2026-11-30", true);

    expect(dateText + weekdayText).toBe("2026年11月30日（月）");
  });

  it("年末の日付と曜日を正しく表示する", () => {
    const { dateText, weekdayText } = formatDiaryDate("2026-12-31", true);

    expect(dateText + weekdayText).toBe("2026年12月31日（木）");
  });

  it("年始の日付と曜日を正しく表示する", () => {
    const { dateText, weekdayText } = formatDiaryDate("2027-01-01", true);

    expect(dateText + weekdayText).toBe("2027年1月1日（金）");
  });
});
