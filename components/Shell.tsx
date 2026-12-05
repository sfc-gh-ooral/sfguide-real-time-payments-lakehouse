'use client';

import { Moon, Sun } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Mark } from '@/components/Mark';
import { ModeChip } from '@/components/ModeChip';

const TABS = [
  { href: '/', label: 'Live monitor' },
  { href: '/pipeline/', label: 'Pipeline' },
  { href: '/incidents/', label: 'Incidents' },
  { href: '/ask/', label: 'Ask payments' },
];
const THEME_KEY = 'rtp-theme';

const readTheme = (): 'dark' | 'light' => (window.localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark');
function subscribeTheme(cb: () => void) {
  window.addEventListener('rtp-theme', cb);
  window.addEventListener('storage', cb);
  return () => { window.removeEventListener('rtp-theme', cb); window.removeEventListener('storage', cb); };
}

function UtcClock() {
  const [now, setNow] = useState<string>();
  useEffect(() => {
    const tick = () => { setNow(new Date().toISOString().slice(11, 19)); };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => { window.clearInterval(id); };
  }, []);
  return <span className="tabular text-xs muted hidden md:inline" aria-label="Current time, UTC">{now ?? '--:--:--'} UTC</span>;
}

export default function Shell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const theme = useSyncExternalStore(subscribeTheme, readTheme, () => 'dark' as const);
  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
  const flip = () => {
    window.localStorage.setItem(THEME_KEY, theme === 'dark' ? 'light' : 'dark');
    window.dispatchEvent(new Event('rtp-theme'));
  };
  const current = (href: string) => (href === '/' ? path === '/' : path.startsWith(href.replace(/\/$/, '')));
  return (
    <div className="min-h-screen flex flex-col">
      <header className="sticky top-0 z-30 border-b" style={{ background: 'var(--bg)', borderColor: 'var(--line)' }}>
        <div className="max-w-[1320px] mx-auto px-4 flex items-center gap-3 pt-3">
          <Link href="/" className="flex items-center gap-2.5 min-w-0">
            <Mark />
            <span className="font-semibold tracking-tight truncate">Real-Time Payments Lakehouse</span>
          </Link>
          <span className="pill hidden lg:inline-flex muted">Northwind Payments · synthetic data</span>
          <div className="ml-auto flex items-center gap-3">
            <UtcClock />
            <button className="btn !p-1.5" onClick={flip} aria-label={theme === 'dark' ? 'Switch to light scheme' : 'Switch to dark scheme'}>
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <ModeChip />
          </div>
        </div>
        <nav className="max-w-[1320px] mx-auto px-4 flex gap-3 sm:gap-6 overflow-x-auto mt-1" aria-label="Screens">
          {TABS.map((t) => (
            <Link key={t.href} href={t.href} className="tab" aria-current={current(t.href) ? 'page' : undefined}>{t.label}</Link>
          ))}
        </nav>
      </header>
      <main className="flex-1 w-full max-w-[1320px] mx-auto px-4 py-5 fade-up">{children}</main>
      <footer className="border-t text-xs muted" style={{ borderColor: 'var(--line)' }}>
        <div className="max-w-[1320px] mx-auto px-4 py-4 flex flex-wrap gap-x-6 gap-y-1 justify-between">
          <span>Illustrative example on synthetic data. Not production software or payments, regulatory or compliance advice.</span>
          <a className="underline" href="https://github.com/sfc-gh-ooral/sfguide-real-time-payments-lakehouse" target="_blank" rel="noreferrer">Source on GitHub</a>
        </div>
      </footer>
    </div>
  );
}
