import { Link } from "react-router";
import { Frame } from "./Frame";

export function NotFoundPage() {
  return (
    <Frame>
      <section className="mail-stream mail-directory empty">
        <h1>ページが見つかりません</h1>
        <Link className="primary" to="/">
          今日のお題に戻る
        </Link>
      </section>
    </Frame>
  );
}
