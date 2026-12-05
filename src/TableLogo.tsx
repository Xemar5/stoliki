/**
 * The Stoliki logo: a small table (stolik), a tabletop slab on splayed legs, the back pair shorter. Drawn like the
 * lucide icons around it (24 × 24, round strokes in the current colour), so it sits in the green brand mark the way an
 * icon would. index.html's start-up screen and public/favicon.svg repeat these shapes: change them together.
 */
export function TableLogo({ size = 24, strokeWidth = 1.8 }: { size?: number; strokeWidth?: number }) {
  return <svg className="table-logo" xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="2.5" y="6" width="19" height="3.5" rx="1.2" />
    <path d="M6 9.5 4.5 18.5" /><path d="M18 9.5l1.5 9" /><path d="M8.5 9.5 8 15" /><path d="M15.5 9.5l.5 5.5" />
  </svg>;
}
