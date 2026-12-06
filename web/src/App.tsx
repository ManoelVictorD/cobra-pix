import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { api } from './lib/api';

function Layout() {
  const [email, setEmail] = useState('');
  const navigate = useNavigate();

  useEffect(() => {
    void api
      .me()
      .then((me) => setEmail(me.email))
      .catch(() => navigate('/login'));
  }, [navigate]);

  async function logout() {
    await api.logout();
    navigate('/login');
  }

  const linkCls = ({ isActive }: { isActive: boolean }) =>
    `rounded-lg px-3 py-2 text-sm font-semibold ${isActive ? 'bg-[#00d4b8]/15 text-[#00d4b8]' : 'text-slate-300 hover:text-white'}`;

  return (
    <div className="min-h-screen">
      <header className="border-b border-slate-800 bg-[#0a1628]/90">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-4 px-4 py-3">
          <Link to="/" className="text-lg font-extrabold tracking-tight">
            cobra<span className="text-[#00d4b8]">-pix</span>
          </Link>
          <nav className="flex gap-1">
            <NavLink to="/" end className={linkCls}>Painel</NavLink>
            <NavLink to="/clientes" className={linkCls}>Clientes</NavLink>
            <NavLink to="/cobrancas/nova" className={linkCls}>Nova cobrança</NavLink>
          </nav>
          <div className="ml-auto flex items-center gap-3">
            <span className="hidden text-sm text-slate-400 sm:inline">{email}</span>
            <button onClick={() => void logout()} className="rounded-lg border border-slate-600 px-3 py-1.5 text-sm font-semibold hover:border-red-400 hover:text-red-300">
              Sair
            </button>
          </div>
        </div>
      </header>
      <main>
        <Outlet />
      </main>
      <footer className="border-t border-slate-800 py-4 text-center text-xs text-slate-500">
        cobra-pix v1 — confirmação de pagamento manual. Sem PSP, sem mensalidade, auto-hospedado.
      </footer>
    </div>
  );
}

export default Layout;
