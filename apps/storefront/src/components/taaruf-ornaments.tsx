/** Decorative pink leaves for the Ta'aruf Cards pages; no state, so server or client. */
const LEAF = "M0 0 C5 -9 15 -9 17 0 C15 9 5 9 0 0Z"

export function Sprig({ className }: { className?: string }) {
  const leaves: [number, number, number, string][] = [
    [30, 10, -150, "#f0527a"],
    [44, 22, -110, "#ff8fab"],
    [40, 38, -60, "#d42a50"],
    [56, 34, -130, "#ffb3c6"],
    [62, 50, -80, "#e8436b"],
    [24, 26, 170, "#ff8fab"],
  ]
  return (
    <svg className={className} viewBox="0 0 90 80" aria-hidden="true" focusable="false">
      <path d="M86 76 C70 60 52 42 38 26 C30 17 26 12 18 6" fill="none" stroke="#6e3346" strokeWidth="1.6" strokeLinecap="round" />
      {leaves.map(([x, y, rotate, fill], i) => (
        <path key={i} d={LEAF} fill={fill} transform={`translate(${x} ${y}) rotate(${rotate})`} />
      ))}
    </svg>
  )
}

export function FloatingLeaves() {
  const spots: [string, string, number, string, number][] = [
    ["6%", "18%", 30, "#ff8fab", 1.4],
    ["88%", "12%", -40, "#f0527a", 1.1],
    ["12%", "72%", 120, "#ffb3c6", 1.6],
    ["84%", "64%", 200, "#e8436b", 1.2],
    ["48%", "92%", 80, "#ff8fab", 1],
    ["70%", "36%", -100, "#ffb3c6", 0.9],
  ]
  return (
    <div className="tc-bg-leaves" aria-hidden="true">
      {spots.map(([left, top, rotate, fill, scale], i) => (
        <svg key={i} style={{ left, top, transform: `rotate(${rotate}deg) scale(${scale})` }} viewBox="-2 -10 22 20">
          <path d={LEAF} fill={fill} />
        </svg>
      ))}
    </div>
  )
}
