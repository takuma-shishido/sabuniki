import "@mantine/core/styles/baseline.css";

import { MantineProvider } from "@mantine/core";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "react-router";
import { router } from "./app/router";
import { theme } from "./app/theme";

try {
  if (localStorage.getItem("sabuniki.theme") === "night")
    document.documentElement.dataset.theme = "night";
} catch {
  // ストレージが無効なら生成りで開始する。
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <MantineProvider theme={theme}>
      <RouterProvider router={router} />
    </MantineProvider>
  </StrictMode>,
);
