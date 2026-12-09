import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import PlatePage from "./pages/PlatePage";
import LoginPage from "./pages/LoginPage";
import CobrarPage from "./pages/CobrarPage";
import VentasPage from "./pages/VentasPage";

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/p/:slug" element={<PlatePage />} />
        <Route path="/app" element={<LoginPage />} />
        <Route path="/app/cobrar" element={<CobrarPage />} />
        <Route path="/app/ventas" element={<VentasPage />} />
        <Route path="*" element={<Navigate to="/app" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
