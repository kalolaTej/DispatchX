const STYLES = {
  PLACED: "bg-slate-100 text-slate-700 ring-slate-200",
  ACCEPTED: "bg-blue-50 text-blue-700 ring-blue-200",
  READY: "bg-amber-50 text-amber-800 ring-amber-200",
  PICKED_UP: "bg-indigo-50 text-indigo-700 ring-indigo-200",
  DELIVERED: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  CANCELLED: "bg-rose-50 text-rose-700 ring-rose-200",
  PENDING: "bg-amber-50 text-amber-700 ring-amber-200",
  SUCCEEDED: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  FAILED: "bg-rose-50 text-rose-700 ring-rose-200",
  REFUNDED: "bg-purple-50 text-purple-700 ring-purple-200",
  REJECTED: "bg-rose-50 text-rose-700 ring-rose-200",
  EXPIRED: "bg-slate-100 text-slate-600 ring-slate-200",
  ONLINE: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  OFFLINE: "bg-slate-100 text-slate-600 ring-slate-200"
};

export default function StatusBadge({ value, className = "" }) {
  const key = String(value || "").toUpperCase();
  const style = STYLES[key] || "bg-slate-100 text-slate-700 ring-slate-200";
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset ${style} ${className}`}
    >
      {key.replaceAll("_", " ")}
    </span>
  );
}
