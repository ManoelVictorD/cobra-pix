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
    `rounded-full px-3.5 py-2 font-display text-sm font-extrabold transition-colors ${isActive ? 'bg-plum-100 text-plum-800' : 'text-muted hover:bg-lilac hover:text-plum-800'}`;

  return (
    <div className="min-h-screen">
      <header className="border-b-2 border-plum-100 bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-4 px-4 py-3">
          <Link to="/" className="font-display text-xl font-black tracking-tight text-ink">
            cobra<span className="text-coral-deep">-pix</span>
            <span className="ml-2 hidden rounded-full bg-lilac px-2.5 py-1 align-middle text-[11px] font-extrabold tracking-wide text-plum-800 sm:inline-block">
              balcão do MEI
            </span>
          </Link>
          <nav className="flex gap-1">
            <NavLink to="/" end className={linkCls}>Painel</NavLink>
            <NavLink to="/clientes" className={linkCls}>Clientes</NavLink>
            <NavLink to="/cobrancas/nova" className={linkCls}>Nova cobrança</NavLink>
          </nav>
          <div className="ml-auto flex items-center gap-3">
            <span className="hidden text-sm font-medium text-muted sm:inline">{email}</span>
            <button onClick={() => void logout()} className="btn btn-ghost-danger px-3! py-1.5! text-sm!">
              Sair
            </button>
          </div>
        </div>
      </header>
      <main id="conteudo" tabIndex={-1}>
        <Outlet />
      </main>
      <footer className="border-t border-plum-200/70 py-5 text-center text-xs font-medium text-muted">
        cobra-pix v1 — confirmação de pagamento manual. Sem PSP, sem mensalidade, auto-hospedado.
      </footer>
    </div>
  );
}

export default Layout;
