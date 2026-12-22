interface ChartLegendProps {
  items: { key: string; label: string; color: string }[];
}

export function ChartLegend({ items }: ChartLegendProps) {
  return (
    <ul className="legend">
      {items.map(({ key, label, color }) => (
        <li key={key}>
          <span className="line-key" style={{ background: color }} />
          {label}
        </li>
      ))}
    </ul>
  );
}
