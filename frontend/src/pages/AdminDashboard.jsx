import { useState, useEffect, useCallback } from "react";
import {
  LayoutDashboard,
  Bike,
  AlertTriangle,
  CreditCard,
  Users,
  ShieldCheck,
  Search,
  Trash2
} from "lucide-react";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  PieChart,
  Pie,
  Cell,
  Legend
} from "recharts";
import Layout from "../components/Layout.jsx";
import StatusBadge from "../components/StatusBadge.jsx";
import LiveMap from "../components/LiveMap.jsx";
import ConfirmDialog from "../components/ConfirmDialog.jsx";
import api, { getErrorMessage } from "../api/client.js";
import { getSocket } from "../utils/socket.js";
import { useAuth } from "../context/AuthContext.jsx";

const PIE_COLORS = ["#10b981", "#f59e0b", "#ef4444", "#64748b", "#3b82f6"];

export default function AdminDashboard() {
  const { user: currentUser } = useAuth();
  const [tab, setTab] = useState("overview");
  const [stats, setStats] = useState(null);
  const [analytics, setAnalytics] = useState(null);
  const [riders, setRiders] = useState([]);
  const [delayed, setDelayed] = useState([]);
  const [pending, setPending] = useState([]);
  const [payments, setPayments] = useState([]);
  const [users, setUsers] = useState([]);
  const [userSearch, setUserSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const fetchAll = useCallback(async () => {
    try {
      const [statsRes, analyticsRes, ridersRes, delayedRes, pendingRes, payRes] = await Promise.all([
        api.get("/api/admin/stats"),
        api.get("/api/admin/analytics"),
        api.get("/api/riders"),
        api.get("/api/admin/delayed-orders"),
        api.get("/api/admin/pending-assignments"),
        api.get("/api/payments")
      ]);
      setStats(statsRes.data?.data);
      setAnalytics(analyticsRes.data?.data);
      setRiders(ridersRes.data?.data || []);
      setDelayed(delayedRes.data?.data || []);
      setPending(pendingRes.data?.data || []);
      setPayments(payRes.data?.data || []);
      setError("");
    } catch (err) {
      setError(getErrorMessage(err));
    }
  }, []);

  const fetchUsers = useCallback(async () => {
    try {
      const res = await api.get("/api/admin/users", {
        params: { search: userSearch, role: roleFilter }
      });
      setUsers(res.data?.data || []);
    } catch {
      // ignore
    }
  }, [userSearch, roleFilter]);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  useEffect(() => {
    if (tab === "users") fetchUsers();
  }, [tab, fetchUsers]);

  // Real-time admin updates via Socket.IO
  useEffect(() => {
    const socket = getSocket();
    socket.emit("join:admin");
    const refresh = () => fetchAll();
    socket.on("admin:stats_changed", refresh);
    socket.on("admin:order_updated", refresh);
    return () => {
      socket.off("admin:stats_changed", refresh);
      socket.off("admin:order_updated", refresh);
    };
  }, [fetchAll]);

  const toggleUserActive = async (u) => {
    try {
      await api.patch(`/api/admin/users/${u._id}`, { isActive: !u.isActive });
      await fetchUsers();
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  const confirmDeleteUser = async () => {
    if (!deleteTarget) return;
    try {
      await api.delete(`/api/admin/users/${deleteTarget._id}`);
      setNotice(`Permanently deleted ${deleteTarget.email} from MongoDB.`);
      setError("");
      setTimeout(() => setNotice(""), 4000);
      await Promise.all([fetchUsers(), fetchAll()]);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setDeleteTarget(null);
    }
  };

  const navItems = [
    { id: "overview", label: "Overview & Charts", icon: LayoutDashboard },
    { id: "fleet", label: "Rider Fleet Map", icon: Bike, badge: stats?.onlineRiders || 0 },
    {
      id: "alerts",
      label: "Pending & Delayed",
      icon: AlertTriangle,
      badge: (pending.length || 0) + (delayed.length || 0)
    },
    { id: "payments", label: "Payments", icon: CreditCard },
    { id: "users", label: "User Management", icon: Users }
  ];

  const statusChartData = stats
    ? Object.entries(stats.statusBreakdown || {}).map(([status, count]) => ({ status, count }))
    : [];

  const offerChartData = analytics
    ? Object.entries(analytics.offerBreakdown || {})
        .filter(([, count]) => count > 0)
        .map(([name, value]) => ({ name, value }))
    : [];

  return (
    <Layout
      title="DispatchX Admin Control Center"
      subtitle="Real-time Tomato dispatch performance, invariants, and city operations"
      navItems={navItems}
      activeTab={tab}
      onTabChange={setTab}
    >
      {notice && (
        <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-700">
          {notice}
        </div>
      )}

      {error && (
        <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {/* OVERVIEW TAB */}
      {tab === "overview" && stats && (
        <div className="space-y-6">
          {/* Invariant Verification Banner */}
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
            <div className="flex items-center gap-3">
              <ShieldCheck className="h-6 w-6 text-emerald-600" />
              <div>
                <p className="text-sm font-bold text-emerald-900">Dispatch Safety Invariants</p>
                <p className="text-xs text-emerald-700">
                  Live MongoDB integrity check across all orders, offers, and rider capacities
                </p>
              </div>
            </div>
            <div className="flex gap-4 text-sm font-bold">
              <span className="rounded-lg bg-white px-3 py-1.5 text-emerald-700 shadow-sm">
                Double Assignments: {analytics?.invariants?.doubleAssignments ?? 0}
              </span>
              <span className="rounded-lg bg-white px-3 py-1.5 text-emerald-700 shadow-sm">
                Capacity Violations: {analytics?.invariants?.capacityViolations ?? 0}
              </span>
            </div>
          </div>

          {/* KPI Grid */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { label: "Total Orders", value: stats.totalOrders, sub: `${stats.activeDeliveries} active deliveries` },
              { label: "Revenue (Paid)", value: `₹${stats.totalRevenue}`, sub: `${stats.paidOrders} verified payments` },
              { label: "Online Riders", value: `${stats.onlineRiders} / ${stats.totalRiders}`, sub: `${stats.availableRiders} with capacity • ${stats.offlineRiders} offline` },
              { label: "Avg Dispatch Latency", value: `${analytics?.avgDispatchSeconds ?? 0}s`, sub: `Acceptance rate: ${analytics?.acceptanceRate ?? 0}%` },
              { label: "Customers", value: stats.totalCustomers, sub: "Registered Tomato users" },
              { label: "Restaurants", value: stats.totalRestaurants, sub: "Partner kitchens" },
              { label: "Pending Assignments", value: stats.pendingAssignments, sub: "READY awaiting rider" },
              { label: "Delayed Orders", value: stats.delayedOrders, sub: ">40 mins active" },
              { label: "Batched Orders", value: stats.batchedOrders ?? 0, sub: "2 orders paired on 1 route" },
              {
                label: "Surge Status",
                value: `${stats.surge?.surgeMultiplier ?? 1}x`,
                sub: `${stats.surge?.surgeLevel ?? "NORMAL"} • ratio ${stats.surge?.demandRatio ?? 0}`
              }
            ].map((kpi) => (
              <div key={kpi.label} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{kpi.label}</p>
                <p className="mt-2 text-2xl font-extrabold text-slate-900">{kpi.value}</p>
                <p className="mt-1 text-xs text-slate-500">{kpi.sub}</p>
              </div>
            ))}
          </div>

          {/* Charts */}
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <h3 className="mb-4 font-bold text-slate-900">Orders by Lifecycle Status</h3>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={statusChartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="status" tick={{ fontSize: 11 }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Bar dataKey="count" fill="#e11d48" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <h3 className="mb-4 font-bold text-slate-900">Dispatch Offer Outcomes</h3>
              <div className="h-64">
                {offerChartData.length > 0 ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={offerChartData} dataKey="value" nameKey="name" outerRadius={85} label>
                        {offerChartData.map((entry, idx) => (
                          <Cell key={entry.name} fill={PIE_COLORS[idx % PIE_COLORS.length]} />
                        ))}
                      </Pie>
                      <Tooltip />
                      <Legend />
                    </PieChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="flex h-full items-center justify-center text-sm text-slate-400">
                    No rider offers created yet. Mark an order READY to start dispatch.
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* FLEET TAB */}
      {tab === "fleet" && (
        <div className="space-y-6">
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <h3 className="mb-3 font-bold text-slate-900">Live Tomato Rider Positions (Redis GEO)</h3>
            <LiveMap height="380px" riders={riders} />
          </div>

          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-3">Rider</th>
                  <th className="px-4 py-3">Vehicle</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Capacity</th>
                  <th className="px-4 py-3">Delivered</th>
                  <th className="px-4 py-3">Last Ping</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {riders.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-3 font-semibold">{r.name}</td>
                    <td className="px-4 py-3 text-xs text-slate-500">
                      {r.vehicleType} • {r.vehicleNumber}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge value={r.isOnline ? "ONLINE" : "OFFLINE"} />
                    </td>
                    <td className="px-4 py-3 font-bold">
                      {r.activeOrderCount} / {r.maxCapacity}
                    </td>
                    <td className="px-4 py-3">{r.totalDeliveries}</td>
                    <td className="px-4 py-3 text-xs text-slate-500">
                      {r.lastUpdatedSecondsAgo !== null ? `${r.lastUpdatedSecondsAgo}s ago` : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* PENDING & DELAYED TAB */}
      {tab === "alerts" && (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h3 className="mb-3 font-bold text-slate-900">
              Pending Rider Assignments ({pending.length})
            </h3>
            <div className="space-y-2">
              {pending.map((o) => (
                <div key={o.id} className="flex items-center justify-between rounded-xl bg-amber-50 p-3 text-sm">
                  <div>
                    <p className="font-bold text-slate-900">{o.orderCode}</p>
                    <p className="text-xs text-slate-600">{o.restaurant?.name}</p>
                  </div>
                  <StatusBadge value={o.status} />
                </div>
              ))}
              {pending.length === 0 && (
                <p className="py-6 text-center text-xs text-slate-400">All READY orders are assigned!</p>
              )}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h3 className="mb-3 font-bold text-slate-900">Delayed Orders ({delayed.length})</h3>
            <div className="space-y-2">
              {delayed.map((o) => (
                <div key={o.id} className="flex items-center justify-between rounded-xl bg-rose-50 p-3 text-sm">
                  <div>
                    <p className="font-bold text-slate-900">{o.orderCode}</p>
                    <p className="text-xs text-slate-600">
                      {o.restaurant?.name} • Rider: {o.assignedRider?.name || "Unassigned"}
                    </p>
                  </div>
                  <StatusBadge value={o.status} />
                </div>
              ))}
              {delayed.length === 0 && (
                <p className="py-6 text-center text-xs text-slate-400">No delayed orders right now.</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* PAYMENTS TAB */}
      {tab === "payments" && (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Transaction ID</th>
                <th className="px-4 py-3">Order</th>
                <th className="px-4 py-3">Customer</th>
                <th className="px-4 py-3">Provider</th>
                <th className="px-4 py-3">Amount</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {payments.map((p) => (
                <tr key={p._id}>
                  <td className="px-4 py-3 font-mono text-xs">{p.transactionId}</td>
                  <td className="px-4 py-3 font-semibold">{p.orderId?.orderCode || "—"}</td>
                  <td className="px-4 py-3">{p.customerId?.fullName || "—"}</td>
                  <td className="px-4 py-3 text-xs font-semibold text-slate-600">{p.provider}</td>
                  <td className="px-4 py-3 font-bold">₹{p.amount}</td>
                  <td className="px-4 py-3">
                    <StatusBadge value={p.status} />
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-500">
                    {new Date(p.createdAt).toLocaleString()}
                  </td>
                </tr>
              ))}
              {payments.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                    No payments processed yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* USERS TAB */}
      {tab === "users" && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-3">
            <div className="relative flex-1 sm:max-w-xs">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="Search users..."
                className="w-full rounded-xl border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm"
              />
            </div>
            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="">All Roles</option>
              <option value="CUSTOMER">Customers</option>
              <option value="RESTAURANT">Restaurants</option>
              <option value="RIDER">Riders</option>
              <option value="ADMIN">Admins</option>
            </select>
          </div>

          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-3">Name</th>
                  <th className="px-4 py-3">Email</th>
                  <th className="px-4 py-3">Role</th>
                  <th className="px-4 py-3">Active</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.map((u) => (
                  <tr key={u._id}>
                    <td className="px-4 py-3 font-semibold">{u.fullName}</td>
                    <td className="px-4 py-3 text-slate-600">{u.email}</td>
                    <td className="px-4 py-3">
                      <StatusBadge value={u.role} />
                    </td>
                    <td className="px-4 py-3 text-xs font-bold">
                      {u.isActive ? (
                        <span className="text-emerald-600">Active</span>
                      ) : (
                        <span className="text-rose-600">Disabled</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex items-center justify-end gap-3">
                        <button
                          type="button"
                          onClick={() => toggleUserActive(u)}
                          className="text-xs font-bold text-slate-700 hover:underline"
                        >
                          {u.isActive ? "Disable" : "Enable"}
                        </button>
                        {String(u._id) !== String(currentUser?._id) ? (
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(u)}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-bold text-rose-600 transition hover:bg-rose-100"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Delete
                          </button>
                        ) : (
                          <span className="text-[11px] font-semibold text-slate-400">You</span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Account Permanently?"
        message={
          deleteTarget
            ? `This will permanently delete ${deleteTarget.fullName} (${deleteTarget.email}) from MongoDB${
                deleteTarget.role === "RIDER"
                  ? ", along with their rider profile, Redis live location, and pending offers"
                  : deleteTarget.role === "RESTAURANT"
                    ? ", along with their restaurant profile and menu items"
                    : ""
              }. This action cannot be undone.`
            : ""
        }
        confirmLabel="Yes, Delete Forever"
        onConfirm={confirmDeleteUser}
        onCancel={() => setDeleteTarget(null)}
      />
    </Layout>
  );
}
