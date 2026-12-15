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

// 日本語変換中・タッチ操作・修飾キー付きの Enter はブラウザーに任せる。
export function enterAction(key: Key, touch: boolean) {
  if (
    key.key !== "Enter" ||
    touch ||
    key.isComposing ||
    key.keyCode === 229 ||
    key.shiftKey ||
    key.ctrlKey ||
    key.altKey ||
    key.metaKey
  )
    return "native";
  return key.repeat ? "ignore" : "send";
}
