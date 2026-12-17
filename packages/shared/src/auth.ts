import { z } from "zod";

/** 新規登録で入力する呼び名。パスキーの管理画面で見分けるために使う。 */
export const UserNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .regex(/^[^\p{Cc}\p{Cf}]+$/u);

export const RegisterOptionsRequestSchema = z.strictObject({ name: UserNameSchema });

/** ログイン中の利用者。 */
export const MeSchema = z.strictObject({ name: z.string() });
export type Me = z.infer<typeof MeSchema>;
