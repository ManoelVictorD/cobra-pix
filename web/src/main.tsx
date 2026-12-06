import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import Layout from './App';
import LoginPage from './pages/Login';
import DashboardPage from './pages/Dashboard';
import ClientesPage from './pages/Clientes';
import NovaCobrancaPage from './pages/NovaCobranca';
import PortalPage from './pages/Portal';
import './index.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/p/:token" element={<PortalPage />} />
        <Route element={<Layout />}>
          <Route path="/" element={<DashboardPage />} />
          <Route path="/clientes" element={<ClientesPage />} />
          <Route path="/cobrancas/nova" element={<NovaCobrancaPage />} />
        </Route>
      </Routes>
    </BrowserRouter>
  </React.StrictMode>,
);
