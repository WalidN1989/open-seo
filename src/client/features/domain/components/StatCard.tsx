export function StatCard({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <div className="min-w-0">
      <div className="space-y-1 p-5">
        <p className="text-xs text-base-content/70">{label}</p>
        <p className="text-2xl font-semibold">{value}</p>
        {hint ? <p className="text-xs text-base-content/65">{hint}</p> : null}
      </div>
    </div>
  );
}
