import { lazy, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { HomePage } from "./pages/HomePage";
import { SiteLayout } from "./components/SiteLayout";
import "./styles.css";
import "./history-tools.css";

const ColumnPage = lazy(() => import("./pages/ColumnPage").then((module) => ({ default: module.ColumnPage })));
const HistoryPage = lazy(() => import("./pages/HistoryPage").then((module) => ({ default: module.HistoryPage })));
const CostsPage = lazy(() => import("./pages/CostsPage").then((module) => ({ default: module.CostsPage })));
const TemporalAskPage = lazy(() => import("./pages/TemporalAskPage").then((module) => ({ default: module.TemporalAskPage })));
const WatchPage = lazy(() => import("./pages/WatchPage").then((module) => ({ default: module.WatchPage })));
const ReviewsPage = lazy(() => import("./pages/ReviewsPage").then((module) => ({ default: module.ReviewsPage })));
const CollectPage = lazy(() => import("./pages/CollectPage").then((module) => ({ default: module.CollectPage })));
const EventLibraryPage = lazy(() => import("./pages/EventLibraryPage").then((module) => ({ default: module.EventLibraryPage })));
const ModelsPage = lazy(() => import("./pages/ModelsPage").then((module) => ({ default: module.ModelsPage })));
const ModelDetailPage = lazy(() => import("./pages/ModelDetailPage").then((module) => ({ default: module.ModelDetailPage })));
const EventsPage = lazy(() => import("./pages/EventsPage").then((module) => ({ default: module.EventsPage })));
const DigestsPage = lazy(() => import("./pages/DigestsPage").then((module) => ({ default: module.DigestsPage })));

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route element={<SiteLayout />}>
          <Route path="/" element={<HomePage />} />
          <Route path="/columns/:kind" element={<ColumnPage />} />
          <Route path="/watch" element={<WatchPage />} />
          <Route path="/collect" element={<CollectPage />} />
          <Route path="/digests" element={<DigestsPage />} />
          <Route path="/costs" element={<CostsPage />} />
          <Route path="/history" element={<HistoryPage />} />
          <Route path="/events" element={<EventsPage />} />
          <Route path="/models" element={<ModelsPage />} />
          <Route path="/models/:id" element={<ModelDetailPage />} />
          <Route path="/reviews" element={<ReviewsPage />} />
          <Route path="/library" element={<EventLibraryPage />} />
          <Route path="/ask" element={<TemporalAskPage />} />
        </Route>
      </Routes>
    </BrowserRouter>
  </StrictMode>,
);
