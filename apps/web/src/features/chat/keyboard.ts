type Key = {
  key: string;
  keyCode: number;
  isComposing: boolean;
  repeat: boolean;
  shiftKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
};

// Ctrl + Enter（Mac では ⌘ + Enter も）だけで送信する。Enter・Shift + Enter・日本語変換中の Enter はブラウザーに任せて改行する。
export function enterAction(key: Key) {
  if (
    key.key !== "Enter" ||
    key.ctrlKey === key.metaKey ||
    key.isComposing ||
    key.keyCode === 229 ||
    key.shiftKey ||
    key.altKey
  )
    return "native";
  return key.repeat ? "ignore" : "send";
}
