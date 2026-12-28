const COLORS = ['#ef6673', '#efa94f', '#d8c94c', '#66b98a', '#6d9fe0']

export function RainbowDotIcon({ size = 18 }: { size?: number }): React.JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className="block shrink-0" aria-hidden="true">
      {COLORS.flatMap((color, band) => Array.from({ length: 13 - band * 2 }, (_, index) => {
        const angle = Math.PI * index / (12 - band * 2)
        const radius = 10 - band * 1.9
        return <circle key={`${band}-${index}`} cx={12 + radius * Math.cos(angle)} cy={18 - radius * Math.sin(angle)} r="0.8" fill={color} />
      }))}
    </svg>
  )
}
