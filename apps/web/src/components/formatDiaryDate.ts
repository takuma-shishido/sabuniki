// お題の日付は日本時間の暦日。端末のタイムゾーンや現在時刻で変換しない。
const weekday = new Intl.DateTimeFormat("ja-JP", { weekday: "short", timeZone: "UTC" });

export function formatDiaryDate(date: string, year = false) {
  const [y, month, day] = date.split("-").map(Number);

  return {
    dateText: `${year ? `${y}年` : ""}${month}月${day}日`,
    weekdayText: `（${weekday.format(new Date(date))}）`,
  };
}
