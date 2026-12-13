import { createBrowserRouter } from "react-router";
import { AnalysisPage } from "../features/analysis/AnalysisPage";
import { DiaryPage } from "../features/diary/DiaryPage";
import { TodayTopicPage } from "../features/topic/TodayTopicPage";
import { AppLayout } from "./AppLayout";
import { NotFoundPage } from "./NotFoundPage";

/**
 * 画面の URL と表示するページの対応表です。
 * 新しい画面を足すときは features/<機能名>/ にページを作り、ここに追加します。
 */
export const router = createBrowserRouter([
  {
    path: "/",
    element: <AppLayout />,
    children: [
      { index: true, element: <TodayTopicPage /> },
      { path: "analysis", element: <AnalysisPage /> },
      { path: "diary", element: <DiaryPage /> },
      { path: "*", element: <NotFoundPage /> },
    ],
  },
]);
