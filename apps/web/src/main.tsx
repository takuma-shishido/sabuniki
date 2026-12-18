import "@mantine/core/styles/baseline.css";
// 見出しの手書き文字。文字の範囲ごとに分かれていて、画面にある字の分だけ読み込む。
import "@fontsource/yusei-magic";

import { MantineProvider } from "@mantine/core";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "react-router";
import { router } from "./app/router";
import { theme } from "./app/theme";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <MantineProvider theme={theme}>
      <RouterProvider router={router} />
    </MantineProvider>
  </StrictMode>,
);
