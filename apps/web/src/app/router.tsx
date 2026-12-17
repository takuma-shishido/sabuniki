import { createBrowserRouter } from "react-router";
import { Mark } from "../components/Stationery";
import { DiaryPage } from "../features/diary/DiaryPage";
import { TodayTopicPage } from "../features/topic/TodayTopicPage";
import { AppLayout } from "./AppLayout";
import { NotFoundPage } from "./NotFoundPage";
import { loadJournal, loadLetter, loadTopic } from "./api";

export const router = createBrowserRouter([
  {
    path: "/",
    element: <AppLayout />,
    loader: loadJournal,
    shouldRevalidate: () => true,
    hydrateFallbackElement: (
      <div className="initial-load" role="status">
        <Mark />
        <p>日記を読み込んでいます</p>
      </div>
    ),
    children: [
      { index: true, element: <TodayTopicPage />, loader: loadTopic },
      { path: "analysis", element: <DiaryPage />, loader: loadLetter },
      { path: "diary", element: <DiaryPage />, loader: loadLetter },
      { path: "*", element: <NotFoundPage /> },
    ],
  },
]);
