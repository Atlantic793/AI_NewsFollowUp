import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { HomePage } from "./pages/HomePage";
import { ColumnPage } from "./pages/ColumnPage";
import { WatchPage } from "./pages/WatchPage";
import { CollectPage } from "./pages/CollectPage";
import { DigestsPage } from "./pages/DigestsPage";
import { CostsPage } from "./pages/CostsPage";
import { HistoryPage } from "./pages/HistoryPage";
import { EventsPage } from "./pages/EventsPage";
import { ModelsPage } from "./pages/ModelsPage";
import { ModelDetailPage } from "./pages/ModelDetailPage";
import { ReviewsPage } from "./pages/ReviewsPage";
import { EventLibraryPage } from "./pages/EventLibraryPage";
import { TemporalAskPage } from "./pages/TemporalAskPage";
import { SiteLayout } from "./components/SiteLayout";
import "./styles.css";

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
