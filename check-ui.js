import assert from "node:assert/strict";

// 一時 D1 とビルド済み画面を使用する。外部サービスの応答は check-demo.js 内で完結する。
export async function checkUI(browser, origin, example, conversations) {
  for (const touch of [false, true]) {
    const page = await browser.newPage({
      viewport: { width: touch ? 390 : 1440, height: touch ? 844 : 900 },
      hasTouch: touch,
      isMobile: touch,
      locale: "ja-JP",
    });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(8000);
    await page.route("**/*", (route) =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
    );
    const button = (name) => page.getByRole("button", { name, exact: true });
    const field = page.locator("#message");

    // サーバーが保存した後に通信を切る。再送時の ID と本文が同じであることを確認する。
    const submissions = [];
    await page.route("**/api/diaries", async (route) => {
      submissions.push(route.request().postDataJSON());
      if (!touch && submissions.length === 1) {
        await route.fetch();
        return route.abort();
      }
      return route.continue();
    });
    await page.goto(origin + "/diary");
    await page.getByRole("main").getByRole("link", { name: "今日のお題に答える" }).click();
    const answer = page.getByRole("textbox", { name: "自分の回答" });
    await button("回答を送る").click();
    await page.getByText("回答を入力してください。").waitFor();
    assert.equal(submissions.length, 0);
    assert.equal(await answer.evaluate((el) => el === el.ownerDocument.activeElement), true);
    await answer.fill(example.answer);
    await button("回答を送る").click();
    if (!touch) await button("同じ内容で再送する").click();

    await button("手紙を開く").waitFor();
    assert.equal(submissions.length, touch ? 1 : 2);
    assert.deepEqual(submissions.at(-1), submissions[0]);
    assert.equal(await page.locator(".letter-other").count(), 0);
    await page.reload();
    await button("手紙を開く").click();
    await field.waitFor();
    if (!touch) await button("比較をやり直す").click();
    await page.locator(".paired").waitFor();
    assert.equal(await page.locator(".letter-other .verbatim").textContent(), example.aiAnswer);
    assert.deepEqual(await page.locator(".paired dd").allTextContents(), ["待ち時間", "食品廃棄"]);
    assert.equal(await page.locator(".chat-pane").isVisible(), !touch);
    assert.equal(await field.evaluate((el) => el.ownerDocument.activeElement === el), false);

    if (touch) await button("チャット").click();
    const sample = page.locator(".ask-line").first();
    await sample.click();
    assert.equal(await field.inputValue(), await sample.textContent());
    assert.equal(await page.locator(".said-me").count(), 0);

    const question = "受け取りの行列と\n廃棄の両方を減らせますか？";
    await field.fill("受け取りの行列と");
    await field.press(touch ? "Enter" : "Shift+Enter");
    await field.pressSequentially("廃棄の両方を減らせますか？");
    assert.equal(await field.inputValue(), question);
    for (const key of [{ isComposing: true }, { keyCode: 229 }, { repeat: true }]) {
      await field.dispatchEvent("keydown", { key: "Enter", bubbles: true, ...key });
      assert.equal(await field.inputValue(), question);
    }
    if (!touch) {
      await button("日記の幅を切り替える").click();
      await page.setViewportSize({ width: 900, height: 800 });
      await page.locator(".journal").waitFor({ state: "hidden" });
      assert.equal(await page.locator(".letter-pane").isVisible(), true);
      assert.equal(await page.locator(".chat-pane").isVisible(), true);
      await page.setViewportSize({ width: 1440, height: 900 });
      await button("日記の幅を切り替える").click();
    }
    await button("夜空に切り替える").click();
    assert.equal(await field.inputValue(), question);

    const before = conversations.length;
    if (touch) await button("チャットに送信").click();
    else await field.press("Enter");
    if (!touch) {
      await button("もう一度試す").click();
    }
    await page.locator(".said-ai").waitFor();
    if (!touch) assert.deepEqual(conversations[0], conversations[1]);
    assert.equal(await page.locator(".said-me p").textContent(), question);
    assert.equal(conversations.length, before + (touch ? 1 : 2));
    assert.deepEqual(conversations.at(-1), [
      ["user", JSON.stringify({ お題: example.topic.question, 相手の回答: example.answer })],
      ["model", example.aiAnswer],
      ["user", question],
    ]);
    const previousReply = await page.locator(".said-ai p").textContent();
    const second = "当日分はどの程度確保しますか？";
    await field.fill(second);
    if (touch) {
      await button("手紙").click();
      assert.equal(await field.inputValue(), second);
    }
    // 返事が確定した直後の通信断。再送中に書いた下書きは履歴へ混ぜない。
    const messages = [];
    await page.route("**/messages", async (route) => {
      messages.push(route.request().postDataJSON());
      if (messages.length === 1) {
        await route.fetch();
        return route.abort();
      }
      return route.continue();
    });
    const beforeSecond = conversations.length;
    await button("チャットに送信").click();
    await button("同じ内容で再送").waitFor();
    assert.equal(await page.getByText("送信を確認できませんでした").count(), 1);
    assert.equal(await field.getAttribute("aria-invalid"), null);
    await field.fill("未送信の下書き");
    await button("同じ内容で再送").click();
    await page.locator(".said-ai").nth(1).waitFor();
    assert.equal(messages.length, 2);
    assert.deepEqual(messages[0], messages[1]);
    assert.equal(conversations.length, beforeSecond + 1);
    assert.equal(await field.inputValue(), "未送信の下書き");
    assert.deepEqual(conversations.at(-1).slice(-2), [
      ["model", previousReply],
      ["user", second],
    ]);

    const calls = conversations.length;
    await page.getByRole("link", { name: "日記一覧をすべて見る" }).click();
    await page.locator(".entries a").click();
    assert.equal(await field.inputValue(), "未送信の下書き");
    await page.reload();
    await page.locator(".said-ai").nth(1).waitFor();
    assert.equal(await field.inputValue(), "");
    await button("生成りに切り替える").waitFor();
    assert.equal(conversations.length, calls);
    assert.deepEqual(errors, []);
    await page.close();
    console.log(
      (touch ? "スマホ" : "PC") + "の送信・開封・比較・自由文の会話・履歴を確認しました。",
    );
  }
}
