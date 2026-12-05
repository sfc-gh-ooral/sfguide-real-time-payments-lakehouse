import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="max-w-md mx-auto text-center py-16 grid gap-3">
      <p className="eyebrow" style={{ color: 'var(--signal)' }}>404</p>
      <h1 className="text-xl font-semibold">Page not found</h1>
      <p className="muted text-sm">This example has four screens: Live monitor, Pipeline, Incidents and Ask payments.</p>
      <div><Link href="/" className="btn btn-primary">Back to the Live monitor</Link></div>
    </div>
  );
}
