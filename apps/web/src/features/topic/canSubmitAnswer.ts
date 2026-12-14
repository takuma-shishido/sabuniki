import type { Topic } from "@sabuniki/shared";

export function canSubmitAnswer(topic: Topic | null, answer: string): boolean {
  return topic !== null && answer.trim() !== "";
}
