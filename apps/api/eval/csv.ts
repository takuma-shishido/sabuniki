/**
 * RFC 4180 程度の CSV（引用符・改行を含むセル）を読む。
 * 引用符の閉じ忘れ・引用符の途中出現・閉じた引用符の後の文字は推測せずエラーにする。
 */
export function parseCsv(text: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  let afterQuote = false;
  let line = 1;

  const endRow = () => {
    row.push(cell);
    rows.push(row);
    row = [];
    cell = "";
    afterQuote = false;
  };

  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    const newline = char === "\n" || char === "\r";
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (char === '"') quoted = false;
      else {
        cell += char;
        if (newline) {
          if (char === "\r" && text[i + 1] === "\n") {
            cell += "\n";
            i++;
          }
          line++;
        }
      }
      if (!quoted) afterQuote = true;
      continue;
    }
    if (afterQuote) {
      if (char === ",") {
        row.push(cell);
        cell = "";
        afterQuote = false;
        continue;
      }
      if (newline) {
        if (char === "\r" && text[i + 1] === "\n") i++;
        endRow();
        line++;
        continue;
      }
      throw new Error(`${line}行目: 引用符を閉じた後に文字があります`);
    }
    if (char === '"') {
      if (cell === "") quoted = true;
      else throw new Error(`${line}行目: 引用符の位置が不正です`);
      continue;
    }
    if (char === ",") {
      row.push(cell);
      cell = "";
      continue;
    }
    if (newline) {
      if (char === "\r" && text[i + 1] === "\n") i++;
      endRow();
      line++;
      continue;
    }
    cell += char;
  }
  if (quoted) throw new Error(`${line}行目: 引用符が閉じていません`);
  if (afterQuote || cell !== "" || row.length > 0) endRow();
  return rows.filter((cells) => cells.some((value) => value.trim() !== ""));
}
