import assert from "node:assert/strict";

// キーボードで表示領域が狭くなっても、下書きと送信ボタンは画面内に残る。
async function checkPhoneEditor(page, answer, send) {
  const screen = page.viewportSize();
  const draft = await answer.inputValue();
  // 背景と条件の下に残る高さを、回答欄が送信ボタンの直前まで使う。
  const full = await answer.boundingBox();
  const sendArea = await send.boundingBox();
  assert.ok(sendArea.y - (full.y + full.height) < 40);
  for (const viewport of [
    { width: 320, height: 568 },
    { width: screen.height, height: screen.width },
    { ...screen, height: 390 },
    screen,
  ]) {
    await page.setViewportSize(viewport);
    await page.waitForFunction(({ width, height }) => {
      const app = globalThis.document.querySelector(".mail-app");
      return app.clientWidth === width && app.clientHeight === height;
    }, viewport);
    const { height } = viewport;
    const editor = await answer.boundingBox();
    const action = await send.boundingBox();
    assert.ok(editor.y >= 0 && editor.y + editor.height <= action.y);
    const bottom = action.y + action.height;
    assert.ok(bottom <= height && bottom > height * 0.9);
    assert.equal(await answer.inputValue(), draft);
  }
  // キーボードで表示領域が下にずれたとき（visualViewport.offsetTop）も、画面全体がその位置に付いてくる。
  const app = page.locator(".mail-app");
  const shift = (offset) =>
    page.evaluate((value) => {
      globalThis.document.documentElement.style.setProperty("--window-offset", value);
    }, offset);
  await shift("120px");
  assert.equal((await app.boundingBox()).y, 120);
  await shift("0px");
  assert.equal((await app.boundingBox()).y, 0);
}

// 振り返りの再確認 GET をサーバーの応答まで受け取った後に保留し、古い応答を後から返せるようにする。
function holdReflectionRead(reflectionEvents) {
  let arrived;
  let release;
  const ready = new Promise((resolve) => {
    arrived = resolve;
  });
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  reflectionEvents.holdRead = { arrived, gate };
  return { ready, release };
}

// 一時 D1 とビルド済み画面を使用する。外部サービスの応答は check-demo.js 内で完結する。
export async function checkUI(browser, origin, example, conversations, briefings, other) {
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
    // Chromium の仮想認証器でパスキーを作ってログインする。スマホ幅ではログアウトしてから同じパスキーで入り直す。
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("WebAuthn.enable");
    const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
      options: {
        protocol: "ctap2",
        transport: "internal",
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    });
    await page.goto(origin + "/diary");
    await button("パスキーでログイン").waitFor();
    // 登録前に、先に自分で答えることと理由を比べられることが分かる。
    const intro = page.getByRole("region", { name: "差分ニキでできること" });
    assert.match(await intro.textContent(), /先に自分で答える.*理由の違い.*自分だけの振り返り/);
    await button("パスキーを作って始める").click();
    assert.equal(
      await page.locator("#auth-error").textContent(),
      "呼び名は1〜40文字で入力してください。",
    );
    await page.getByRole("textbox", { name: "呼び名" }).fill("確認用");
    await button("パスキーを作って始める").click();
    const start = page.getByRole("main").getByRole("link", { name: "今日のお題に答える" });
    await start.waitFor();
    const { credentials } = await cdp.send("WebAuthn.getCredentials", { authenticatorId });
    assert.equal(credentials.length, 1);
    assert.equal(credentials[0].isResidentCredential, true);
    if (touch) {
      await button("ログアウト").click();
      await button("パスキーでログイン").click();
      // ログアウトはトップに戻すので、入り直した後はお題を書く画面が出る。
      await page.getByRole("textbox", { name: "自分の回答" }).waitFor();
      await page.goto(origin + "/diary");
    }
    // お題の読み込みに失敗したら送信欄を出さず、読み込み直せる。
    await page.route("**/api/topics/today", (route) => route.fulfill({ status: 503 }), {
      times: 1,
    });
    await start.click();
    await page.getByRole("heading", { name: "今日のお題を読み込めませんでした" }).waitFor();
    const send = button("回答を送る");
    assert.equal(await send.count(), 0);
    assert.equal(submissions.length, 0);
    await button("もう一度読み込む").click();
    const answer = page.getByRole("textbox", { name: "自分の回答" });
    await answer.waitFor();
    // 入力欄は一つのまま、目的と理由を考える問いを添える。AI の回答はまだ出さない。
    assert.match(await answer.getAttribute("aria-describedby"), /\banswer-hint\b/);
    assert.equal(
      await page.locator("#answer-hint").textContent(),
      "誰のどんな困りごとを解決したい？ その案を選んだ理由は？",
    );
    assert.equal(await page.locator("#compose textarea").count(), 1);
    assert.equal(await page.locator(".letter-other").count(), 0);
    assert.equal(
      await page.locator(".letter-topic .topic-brief p").textContent(),
      example.topic.background,
    );
    assert.deepEqual(
      await page.locator(".letter-topic .topic-brief li").allTextContents(),
      example.topic.conditions,
    );
    // 回答前に前提を質問する。出題者にはお題と本人の問答だけを送る。スマホは「質問」に切り替える。
    const asking = "学食の席は何席ですか？";
    if (touch) {
      await button("質問").click();
      assert.equal(await answer.isVisible(), false);
    }
    const ask = page.getByRole("textbox", { name: "出題者に質問" });
    await ask.fill(asking);
    await button("質問を送る").click();
    await page.locator(".ask-pane .said-ai p", { hasText: "120席です。" }).waitFor();
    const clarification = { question: asking, answer: "席は120席です。" };
    assert.deepEqual(await page.locator(".ask-pane .said-me p").allTextContents(), [asking]);
    assert.deepEqual(await page.locator(".ask-pane .said-ai p").allTextContents(), [
      clarification.answer,
    ]);
    assert.equal(await ask.inputValue(), "");
    assert.equal(
      JSON.stringify(briefings.at(-1)).includes(example.aiAnswer),
      false,
      "出題者に AI の手紙を渡さない",
    );
    assert.deepEqual(briefings.at(-1).at(-1), ["user", asking]);
    if (touch) {
      await button("回答").click();
      assert.equal(await ask.isVisible(), false);
    } else {
      assert.equal(await answer.isVisible(), true);
    }

    for (const invalid of ["", "  ", "　", "\n"]) {
      await answer.fill(invalid);
      await send.click();
      await page.getByText("回答を入力してください。").waitFor();
      assert.equal(submissions.length, 0);
      assert.equal(await answer.evaluate((el) => el === el.ownerDocument.activeElement), true);
    }
    await answer.fill(example.answer);
    if (touch) await checkPhoneEditor(page, answer, send);
    assert.equal(submissions.length, 0);
    const submitArea = await send.boundingBox();
    if (touch) {
      await send.click();
    } else {
      // 同じ描画内の連打でも、明示的な再送までは POST が一度だけになる。
      await send.evaluate((el) => {
        el.click();
        el.click();
      });
      const retry = button("同じ内容で再送する");
      await retry.waitFor();
      assert.equal(submissions.length, 1);
      await retry.click();
    }

    await button("手紙を開く").waitFor();
    if (touch) {
      const openArea = await button("手紙を開く").boundingBox();
      assert.ok(openArea.y + openArea.height < submitArea.y);
    }
    assert.equal(submissions.length, touch ? 1 : 2);
    assert.equal(submissions[0].answer, example.answer);
    assert.deepEqual(submissions.at(-1), submissions[0]);
    assert.equal(await page.locator(".letter-other").count(), 0);
    await page.reload();
    await button("手紙を開く").click();
    await field.waitFor();
    if (!touch) await button("比較をやり直す").click();
    await page.locator(".separate .paired").waitFor();
    assert.equal(
      await page.locator(".letter-pane .letter-other .verbatim").textContent(),
      example.aiAnswer,
    );
    assert.deepEqual(await page.locator(".separate .paired dd").allTextContents(), [
      "待ち時間",
      "食品廃棄",
    ]);
    // 共通点も自分とAIの原文からの引用を対で表示する。
    assert.deepEqual(await page.locator(".shared .paired dd").allTextContents(), [
      "事前注文",
      "事前注文",
    ]);
    assert.deepEqual(await page.locator(".letter-pane .topic-ask dt").allTextContents(), [asking]);
    assert.equal(await page.locator(".chat-pane").isVisible(), !touch);
    assert.equal(await field.evaluate((el) => el.ownerDocument.activeElement === el), false);

    // 手紙の下で、自分だけの振り返りを書く。保存しても AI は呼ばない。
    const reflection = page.locator(".reflection");
    const reflectionText = "私は昼休みの短い人の時間を優先した";
    const beforeReflection = conversations.length;
    await button("振り返りを書く").click();
    await page.getByRole("textbox", { name: "自分の振り返り" }).fill(reflectionText);
    await button("振り返りを保存").click();
    await reflection.getByText("振り返りを保存しました。").waitFor();
    assert.equal(await reflection.locator(".verbatim").textContent(), reflectionText);
    assert.equal(await page.locator(".letter-own .verbatim").textContent(), example.answer);
    assert.equal(conversations.length, beforeReflection);

    if (touch) await button("チャット").click();
    const original = page.locator(".chat-pane .letter-other .verbatim");
    assert.equal(await original.isVisible(), touch);
    if (touch) assert.equal(await original.textContent(), example.aiAnswer);
    assert.equal(await page.locator(".said-me").count(), 0);

    const question = "受け取りの行列と\n廃棄の両方を減らせますか？";
    await field.fill("受け取りの行列と");
    await field.press("Enter");
    await field.pressSequentially("廃棄の両方を減らせますか？");
    assert.equal(await field.inputValue(), question);
    for (const key of [{ isComposing: true }, { keyCode: 229 }, { repeat: true }]) {
      await field.dispatchEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, ...key });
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
    assert.equal(await field.inputValue(), question);

    const before = conversations.length;
    if (touch) await button("チャットに送信").click();
    else await field.press("Control+Enter");
    if (!touch) {
      await button("もう一度試す").click();
    }
    await page.locator(".said-ai").waitFor();
    if (!touch) assert.deepEqual(conversations[0], conversations[1]);
    assert.equal(await page.locator(".said-me p").textContent(), question);
    assert.equal(conversations.length, before + (touch ? 1 : 2));
    assert.deepEqual(conversations.at(-1), [
      [
        "user",
        JSON.stringify({
          お題: example.topic.question,
          背景: example.topic.background,
          条件: example.topic.conditions,
          確認した前提: [clarification],
          相手の回答: example.answer,
        }),
      ],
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
    // 再送を待つ間、日記の一覧も通信中とは書かない。
    assert.deepEqual(await page.locator(".journal-state").allTextContents(), ["送信を確認"]);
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
    await page.locator(".entries a", { hasText: example.topic.question }).click();
    assert.equal(await field.inputValue(), "未送信の下書き");
    await page.reload();
    await page.locator(".said-ai").nth(1).waitFor();
    assert.equal(await field.inputValue(), "");
    assert.equal(conversations.length, calls);
    // 開き直しても振り返りは当初の回答と分けて読め、書き直しと削除ができる。会話には混ざらない。
    if (touch) await button("手紙").click();
    await reflection.locator(".verbatim").waitFor();
    assert.equal(await reflection.locator(".verbatim").textContent(), reflectionText);
    assert.equal(JSON.stringify(conversations).includes(reflectionText), false);
    const rewritten = "待ち時間を優先した。読んで、廃棄も気になった。";
    // 振り返りの PUT・DELETE は、サーバーが処理した後に応答だけを失わせる（write: "after"）。
    // PC では照合の GET も 1 回失わせ、未確認の間は古い状態を出さず、再確認で正しい状態になることを
    // 確かめる。スマホでは照合の GET が成功し、そのまま結果を確定できることを確かめる。
    // write: "before" はサーバーに届く前に落とし、hold は渡した Promise が解決するまで送らない。
    const lose = { write: false, read: false, hold: null };
    const reflectionEvents = { writes: [], holdRead: null };
    await page.route("**/reflection", async (route) => {
      const request = route.request();
      const write = request.method() !== "GET";
      if (write) {
        const data = request.postData();
        reflectionEvents.writes.push({
          method: request.method(),
          body: data === null ? null : JSON.parse(data),
        });
      }
      if (write && lose.hold) {
        const gate = lose.hold;
        lose.hold = null;
        await gate;
        return route.continue();
      }
      if (write && lose.write) {
        const when = lose.write;
        lose.write = false;
        if (when === "after") await route.fetch();
        return route.abort();
      }
      if (!write && lose.read) {
        lose.read = false;
        return route.abort();
      }
      if (!write && reflectionEvents.holdRead) {
        const hold = reflectionEvents.holdRead;
        reflectionEvents.holdRead = null;
        const response = await route.fetch();
        hold.arrived();
        await hold.gate;
        return route.fulfill({ response });
      }
      return route.continue();
    });
    await button("書き直す").click();
    const editor = page.getByRole("textbox", { name: "自分の振り返り" });
    await editor.fill(rewritten);
    Object.assign(lose, { write: "after", read: !touch });
    await button("振り返りを保存").click();
    if (!touch) {
      await reflection.getByText("もう一度保存するか、状態を確認してください。").waitFor();
      assert.equal(await editor.inputValue(), rewritten);
      await button("やめる").click();
      await reflection
        .getByText("振り返りを保存できたか確認できませんでした。", { exact: true })
        .waitFor();
      assert.equal(await reflection.locator(".verbatim").count(), 0);
      assert.equal(await button("書き直す").count(), 0);
      assert.equal(await button("振り返りを書く").count(), 0);
      const putRead = holdReflectionRead(reflectionEvents);
      await button("状態を確認する").click();
      await putRead.ready;
      await reflection.getByText("確認しています…").waitFor();
      assert.equal(await reflection.locator(".verbatim").count(), 0);
      assert.equal(await reflection.getByText(reflectionText).count(), 0);
      assert.equal(await button("書き直す").count(), 0);
      assert.equal(await button("消す").count(), 0);
      assert.equal(await button("振り返りを書く").count(), 0);
      assert.equal(await button("確認しています…").isDisabled(), true);
      putRead.release();
    }
    await reflection.getByText("振り返りを保存しました。").waitFor();
    assert.equal(await reflection.locator(".verbatim").textContent(), rewritten);
    assert.equal(await editor.count(), 0);
    await page.reload();
    if (touch) await button("手紙").click();
    await reflection.locator(".verbatim", { hasText: rewritten }).waitFor();
    await button("消す").click();
    await reflection.getByRole("group", { name: "振り返りを消す確認" }).waitFor();
    Object.assign(lose, { write: "after", read: !touch });
    await button("消す").click();
    if (!touch) {
      await reflection
        .getByText("振り返りを消せたか確認できませんでした。", { exact: true })
        .waitFor();
      assert.equal(await reflection.locator(".verbatim").count(), 0);
      assert.equal(await reflection.getByRole("group", { name: "振り返りを消す確認" }).count(), 0);
      assert.equal(await button("書き直す").count(), 0);
      const deleteRead = holdReflectionRead(reflectionEvents);
      await button("状態を確認する").click();
      await deleteRead.ready;
      await reflection.getByText("確認しています…").waitFor();
      assert.equal(await reflection.locator(".verbatim").count(), 0);
      assert.equal(await reflection.getByText(rewritten).count(), 0);
      assert.equal(await button("書き直す").count(), 0);
      assert.equal(await button("消す").count(), 0);
      assert.equal(await button("振り返りを書く").count(), 0);
      assert.equal(await button("確認しています…").isDisabled(), true);
      deleteRead.release();
    }
    await reflection.getByText("振り返りを消しました。", { exact: false }).waitFor();
    await button("振り返りを書く").waitFor();
    assert.equal(await reflection.locator(".verbatim").count(), 0);
    assert.deepEqual(lose, { write: false, read: false, hold: null });
    await page.reload();
    if (touch) await button("手紙").click();
    await button("振り返りを書く").waitFor();
    assert.equal(await reflection.locator(".verbatim").count(), 0);
    assert.equal(await page.locator(".letter-own .verbatim").textContent(), example.answer);
    assert.equal(await page.locator(".said-ai").count(), 2);
    assert.equal(conversations.length, calls);
    if (!touch) {
      await checkAnsweredElsewhere(page, origin);
      await checkReflectionDrafts(page, lose, reflectionEvents, example, other, conversations);
    }
    assert.deepEqual(errors, []);
    await page.close();
    console.log(
      (touch ? "スマホ" : "PC") +
        "の送信・開封・比較・自由文の会話・履歴・振り返りを確認しました。",
    );
  }
  await checkStalledAssets(browser, origin);
}

// 振り返りの書きかけと結果を確かめていない操作は、ログイン中の画面に日記ごとに残る。
// 別の日記から戻ったら照合し、再確認では送った文と書き足した分を区別する。AI は呼ばない。
async function checkReflectionDrafts(page, lose, reflectionEvents, example, other, conversations) {
  const button = (name) => page.getByRole("button", { name, exact: true });
  const reflection = page.locator(".reflection");
  const editor = page.getByRole("textbox", { name: "自分の振り返り" });
  const journal = (question) => page.locator(".journal-link", { hasText: question });
  const before = conversations.length;
  // 別の日記を1件作り、一覧を読み直してから元の日記を開く。
  const created = await page.evaluate(
    async (body) => {
      const response = await fetch("/api/diaries", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      return response.status;
    },
    { topicId: other.topic.id, answer: other.answer, submissionId: crypto.randomUUID() },
  );
  assert.equal(created, 200);
  await page.getByRole("link", { name: "日記一覧をすべて見る" }).click();
  await page.locator(".entries a", { hasText: example.topic.question }).click();
  await button("振り返りを書く").waitFor();
  const leave = async () => {
    await journal(other.topic.question).click();
    await button("手紙を開く").waitFor();
    assert.equal(await reflection.count(), 0);
    await journal(example.topic.question).click();
  };

  // 新しい文の PUT と照合の GET がどちらも届かない。別の日記から戻ると照合し、書いた文を戻す。
  const first = "書き途中の振り返り";
  await button("振り返りを書く").click();
  await editor.fill(first);
  Object.assign(lose, { write: "before", read: true });
  await button("振り返りを保存").click();
  await reflection.getByText("もう一度保存するか、状態を確認してください。").waitFor();
  await leave();
  await reflection.getByText("保存できませんでした。書いた文は残っています。").waitFor();
  assert.equal(await editor.inputValue(), first);
  // 保存していない書きかけも、日記を移っても残る。
  await editor.fill(first + "。続き");
  await leave();
  await reflection.getByText("前に書いていた下書きを戻しました。まだ保存していません。").waitFor();
  assert.equal(await editor.inputValue(), first + "。続き");
  await button("振り返りを保存").click();
  await reflection.getByText("振り返りを保存しました。").waitFor();
  assert.equal(await reflection.locator(".verbatim").textContent(), first + "。続き");

  // 文 A は保存されたが応答と照合が届かない間に B を書き足した。再確認では A だけが保存済みと示す。
  const a = "A：待ち時間を優先した。";
  const b = "B：廃棄も気になった。";
  await button("書き直す").click();
  await editor.fill(a);
  Object.assign(lose, { write: "after", read: true });
  await button("振り返りを保存").click();
  await reflection.getByText("もう一度保存するか、状態を確認してください。").waitFor();
  await editor.fill(a + b);
  await button("状態を確認する").click();
  await reflection
    .getByText("その後に書き足した分はまだ保存されていません。", { exact: false })
    .waitFor();
  assert.equal(await reflection.locator(".reflection-saved .verbatim").textContent(), a);
  assert.equal(await editor.inputValue(), a + b);
  assert.equal(await reflection.getByText("振り返りを保存しました。").count(), 0);
  await button("振り返りを保存").click();
  await reflection.getByText("振り返りを保存しました。").waitFor();
  assert.equal(await reflection.locator(".verbatim").textContent(), a + b);

  // 書き込み中に別の日記へ移っても、戻ったら結果を待ってから照合する。
  const c = "C：移動中に保存した。";
  let release;
  lose.hold = new Promise((resolve) => {
    release = resolve;
  });
  await button("書き直す").click();
  await editor.fill(c);
  await button("振り返りを保存").click();
  await leave();
  await reflection.getByText("読み込んでいます…").waitFor();
  release();
  await reflection.getByText("振り返りを保存しました。").waitFor();
  assert.equal(await reflection.locator(".verbatim").textContent(), c);
  assert.equal(await editor.count(), 0);

  // 下書きはログイン中のこの画面だけに残す。再読み込みでは残らない。
  await button("書き直す").click();
  await editor.fill("残さない下書き");
  await page.reload();
  await reflection.locator(".verbatim", { hasText: c }).waitFor();
  assert.equal(await editor.count(), 0);

  // 前のPUTがサーバーに届く前に保留されたまま別の日記へ移り、戻った読み込み中に書き足しても、
  // 前のPUTと再訪GETが終わるまでは送らず、照合の後は書き足した分を残して保存できる。
  const held = "D：保留中に書いた文。";
  const heldAndMore = held + "追記した分。";
  const beforeHeld = reflectionEvents.writes.length;
  let releasePut;
  lose.hold = new Promise((resolve) => {
    releasePut = resolve;
  });
  await button("書き直す").click();
  await editor.fill(held);
  await button("振り返りを保存").click();
  await leave();
  await reflection.getByText("読み込んでいます…").waitFor();
  assert.equal(await editor.inputValue(), held);
  await editor.fill(heldAndMore);
  assert.equal(await button("振り返りを保存").isDisabled(), true);
  await editor.evaluate((el) => el.form.requestSubmit());
  await page.waitForTimeout(50);
  releasePut();
  await reflection
    .getByText("その後に書き足した分はまだ保存されていません。", { exact: false })
    .waitFor();
  assert.equal(await reflection.locator(".reflection-saved .verbatim").textContent(), held);
  assert.equal(await editor.inputValue(), heldAndMore);
  assert.equal(await button("振り返りを保存").isDisabled(), false);
  await button("振り返りを保存").click();
  await reflection.getByText("振り返りを保存しました。").waitFor();
  assert.equal(await reflection.locator(".verbatim").textContent(), heldAndMore);
  await page.reload();
  await reflection.locator(".verbatim", { hasText: heldAndMore }).waitFor();
  assert.equal(await reflection.locator(".verbatim").textContent(), heldAndMore);
  assert.deepEqual(
    reflectionEvents.writes.slice(beforeHeld).map(({ method, body }) => [method, body?.body]),
    [
      ["PUT", held],
      ["PUT", heldAndMore],
    ],
  );

  // 再訪GETが古い保存内容を返しても、読み込み中は保存せず、追記を消さずに照合の後で保存できる。
  const restart = "E：再訪中に書き足す前。";
  const restartAndMore = restart + "再訪中に書き足した分。";
  await button("書き直す").click();
  await editor.fill(restart);
  await journal(other.topic.question).click();
  await button("手紙を開く").waitFor();
  assert.equal(await reflection.count(), 0);
  let readArrived;
  let releaseRead;
  const arrived = new Promise((resolve) => {
    readArrived = resolve;
  });
  const gate = new Promise((resolve) => {
    releaseRead = resolve;
  });
  reflectionEvents.holdRead = { arrived: readArrived, gate };
  const beforeRead = reflectionEvents.writes.length;
  await journal(example.topic.question).click();
  await reflection.getByText("読み込んでいます…").waitFor();
  await arrived;
  await editor.fill(restartAndMore);
  assert.equal(await button("振り返りを保存").isDisabled(), true);
  await editor.evaluate((el) => el.form.requestSubmit());
  await page.waitForTimeout(50);
  releaseRead();
  await reflection.getByText("読み込んでいます…").waitFor({ state: "detached" });
  assert.equal(await editor.inputValue(), restartAndMore);
  assert.equal(await button("振り返りを保存").isDisabled(), false);
  await button("振り返りを保存").click();
  await reflection.getByText("振り返りを保存しました。").waitFor();
  assert.equal(await reflection.locator(".verbatim").textContent(), restartAndMore);
  await page.reload();
  await reflection.locator(".verbatim", { hasText: restartAndMore }).waitFor();
  assert.equal(await reflection.locator(".verbatim").textContent(), restartAndMore);
  assert.deepEqual(
    reflectionEvents.writes.slice(beforeRead).map(({ method, body }) => [method, body?.body]),
    [["PUT", restartAndMore]],
  );

  // DELETE成功後に応答と自動照合を落とし、手動再確認GETを保留しても、確認中は旧文と
  // 編集・削除の操作を出さず、完了後も日記を再訪しても古い下書きを復活させない。
  await button("消す").click();
  await reflection.getByRole("group", { name: "振り返りを消す確認" }).waitFor();
  Object.assign(lose, { write: "after", read: true });
  await button("消す").click();
  await reflection.getByText("振り返りを消せたか確認できませんでした。", { exact: true }).waitFor();
  assert.equal(await reflection.locator(".verbatim").count(), 0);
  const deleteRecheck = holdReflectionRead(reflectionEvents);
  await button("状態を確認する").click();
  await deleteRecheck.ready;
  await reflection.getByText("確認しています…").waitFor();
  assert.equal(await reflection.locator(".verbatim").count(), 0);
  assert.equal(await reflection.getByText(restartAndMore).count(), 0);
  assert.equal(await button("書き直す").count(), 0);
  assert.equal(await button("消す").count(), 0);
  assert.equal(await button("振り返りを書く").count(), 0);
  assert.equal(await button("やめる").count(), 0);
  assert.equal(await button("確認しています…").isDisabled(), true);
  deleteRecheck.release();
  await reflection.getByText("振り返りを消しました。", { exact: false }).waitFor();
  assert.equal(await reflection.locator(".verbatim").count(), 0);
  assert.equal(await editor.count(), 0);
  assert.equal(await reflection.getByText(restartAndMore).count(), 0);
  await leave();
  await button("振り返りを書く").waitFor();
  assert.equal(await reflection.locator(".verbatim").count(), 0);
  assert.equal(await editor.count(), 0);
  assert.equal(await reflection.getByText(restartAndMore).count(), 0);

  // PUT成功後に応答と自動照合を落とし、未編集のまま手動再確認GETを保留しても、確認中は
  // 更新前の文と編集・削除の操作を出さず、完了後も日記を再訪しても古い下書きを復活させない。
  const oldSaved = "F：更新前の保存済み。";
  const newSaved = "G：更新後の文。";
  await button("振り返りを書く").click();
  await editor.fill(oldSaved);
  await button("振り返りを保存").click();
  await reflection.getByText("振り返りを保存しました。").waitFor();
  assert.equal(await reflection.locator(".verbatim").textContent(), oldSaved);
  await button("書き直す").click();
  await editor.fill(newSaved);
  Object.assign(lose, { write: "after", read: true });
  await button("振り返りを保存").click();
  await reflection.getByText("もう一度保存するか、状態を確認してください。").waitFor();
  await button("やめる").click();
  await reflection
    .getByText("振り返りを保存できたか確認できませんでした。", { exact: true })
    .waitFor();
  assert.equal(await reflection.locator(".verbatim").count(), 0);
  assert.equal(await reflection.getByText(oldSaved).count(), 0);
  const putRecheck = holdReflectionRead(reflectionEvents);
  await button("状態を確認する").click();
  await putRecheck.ready;
  await reflection.getByText("確認しています…").waitFor();
  assert.equal(await reflection.locator(".verbatim").count(), 0);
  assert.equal(await reflection.getByText(oldSaved).count(), 0);
  assert.equal(await button("書き直す").count(), 0);
  assert.equal(await button("消す").count(), 0);
  assert.equal(await button("振り返りを書く").count(), 0);
  assert.equal(await button("やめる").count(), 0);
  assert.equal(await button("確認しています…").isDisabled(), true);
  putRecheck.release();
  await reflection.getByText("振り返りを保存しました。").waitFor();
  assert.equal(await reflection.locator(".verbatim").textContent(), newSaved);
  assert.equal(await editor.count(), 0);
  assert.equal(await reflection.getByText(oldSaved).count(), 0);
  await leave();
  await reflection.locator(".verbatim", { hasText: newSaved }).waitFor();
  assert.equal(await reflection.locator(".verbatim").textContent(), newSaved);
  assert.equal(await editor.count(), 0);
  assert.equal(await reflection.getByText(oldSaved).count(), 0);
  assert.equal(reflectionEvents.holdRead, null);
  assert.deepEqual(lose, { write: false, read: false, hold: null });
  assert.equal(conversations.length, before);
}

// 別の画面で先に回答した後に、それを知らずに開いていた画面から送っても日記は増えない。
// 回答済みと分かり、保存済みの日記を開ける。
async function checkAnsweredElsewhere(page, origin) {
  const list = () =>
    page.evaluate(async () => (await (await fetch("/api/diaries")).json()).diaries);
  // 先に保存した回答を一覧で知らないまま開いていた画面を再現する。
  await page.route(
    (url) => url.pathname === "/api/diaries" && url.searchParams.get("include") === "opened",
    (route) => route.fulfill({ json: { diaries: [] } }),
    { times: 1 },
  );
  // 複数ジャンルの日でも、回答済みと分かった後は切り替えの案内を出さない。
  await page.route(
    "**/api/topics/today",
    async (route) => {
      const { topics } = await (await route.fetch()).json();
      const other = { ...topics[0], id: "other-genre", genre: "society" };
      return route.fulfill({ json: { topics: [...topics, other] } });
    },
    { times: 1 },
  );
  await page.goto(origin + "/");
  const genres = page.getByRole("group", { name: "ジャンル" });
  await genres.waitFor();
  const text = "別の画面で書いた回答";
  await page.getByRole("textbox", { name: "自分の回答" }).fill(text);
  const [saved] = await list();
  await page.getByRole("button", { name: "回答を送る", exact: true }).click();
  await page.getByRole("heading", { name: "この日のお題には回答済みです" }).waitFor();
  assert.equal(await page.locator(".delivery-paper").getByText(text).count(), 1);
  assert.equal(await genres.count(), 0);
  assert.equal(await page.getByText("回答を消すと切り替えられます").count(), 0);
  assert.deepEqual(await list(), [saved]);
  await page.getByRole("link", { name: "保存済みの日記を開く" }).click();
  await page.waitForURL(
    (url) => url.pathname === "/diary" && url.searchParams.get("id") === saved.id,
  );
  await page
    .getByRole("button", { name: "手紙を開く" })
    .or(page.locator(".paired"))
    .first()
    .waitFor();
  // 日記を開いた後に今日のお題へ戻ると、送れなかった下書きは残さず保存済みの日記へ移る。
  // react-router の history.state.idx で、トップへ進んでから日記へ置き換わったことを確かめる。
  const before = await page.evaluate(() => globalThis.history.state.idx);
  await page.getByRole("link", { name: "差分ニキ　今日のお題" }).click();
  await page.waitForFunction(
    ([idx, id]) =>
      globalThis.history.state.idx > idx &&
      globalThis.location.pathname === "/diary" &&
      new URLSearchParams(globalThis.location.search).get("id") === id,
    [before, saved.id],
  );
  assert.equal(await page.getByRole("textbox", { name: "自分の回答" }).count(), 0);
}

// 手書きの字が届かず、ニキの絵の読み込みに失敗しても、読み込み画面を重ねたままにしない。
async function checkStalledAssets(browser, origin) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: "ja-JP" });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
  );
  await page.route(/\.woff2?$/, () => {});
  await page.route(/\.(png|webp)$/, (route) => route.abort());
  await page.goto(origin + "/");
  const cover = page.locator(".initial-load.cover");
  await cover.waitFor();
  await cover.waitFor({ state: "detached", timeout: 4000 });
  await page
    .getByRole("button", { name: "パスキーでログイン", exact: true })
    .click({ trial: true });
  assert.deepEqual(errors, []);
  await page.close();
  console.log("字と絵が届かなくても読み込み画面が外れることを確認しました。");
}
