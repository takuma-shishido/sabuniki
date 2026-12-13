/** JST は通年 UTC+9。ホストのタイムゾーンに依存しない。 */
export function japanDate(now = new Date()): string {
  return new Date(now.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}
