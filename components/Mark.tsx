// Brand mark: three payment lanes; the middle one carries a pulse (see docs/DESIGN.md).
export function Mark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="#121821" stroke="#36D3C5" strokeOpacity=".5" />
      <path d="M7 10h18M7 22h18" stroke="#9AA9BA" strokeWidth="2" strokeLinecap="round" />
      <path d="M7 16h5l2-4 3 8 2-4h6" fill="none" stroke="#36D3C5" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
