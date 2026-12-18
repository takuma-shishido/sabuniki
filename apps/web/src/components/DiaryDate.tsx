import { formatDiaryDate } from "./formatDiaryDate";

export function DiaryDate({ date, year = false }: { date: string; year?: boolean }) {
  const { dateText, weekdayText } = formatDiaryDate(date, year);

  return (
    <time dateTime={date}>
      {dateText}
      <span>{weekdayText}</span>
    </time>
  );
}
