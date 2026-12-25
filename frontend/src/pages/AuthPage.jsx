import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Flame, ShoppingBag, Store, Bike } from "lucide-react";
import { useAuth } from "../context/AuthContext.jsx";
import { getErrorMessage } from "../api/client.js";

const ROLE_ROUTE = {
  CUSTOMER: "/customer",
  RESTAURANT: "/restaurant",
  RIDER: "/rider",
  ADMIN: "/admin"
};

const DEMO_USERS = [
  {
    label: "Customer",
    name: "Priya Sharma",
    email: "priya.sharma@tomato-app.in",
    icon: ShoppingBag,
    style: "border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
  },
  {
    label: "Restaurant",
    name: "Spice Route Kitchen",
    email: "rajesh.patel@spiceroute.in",
    icon: Store,
    style: "border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100"
  },
  {
    label: "Rider",
    name: "Arjun Mehta",
    email: "arjun.mehta@tomato-app.in",
    icon: Bike,
    style: "border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100"
  }
];

const DEMO_PASSWORD = "Tomato@2026";

export default function AuthPage() {
  const { login, register } = useAuth();
  const navigate = useNavigate();

  const [mode, setMode] = useState("login");
  const [form, setForm] = useState({
    fullName: "",
    username: "",
    email: "",
    password: "",
    role: "CUSTOMER",
    phone: "",
    address: "",
    restaurantName: "",
    cuisine: "",
    vehicleType: "BIKE",
    maxCapacity: 2
  });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const user =
        mode === "login"
          ? await login({ email: form.email, password: form.password })
          : await register(form);
      navigate(ROLE_ROUTE[user.role] || "/customer", { replace: true });
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  // One-click direct login into a demo dashboard
  const handleDemoLogin = async (email) => {
    setError("");
    setSubmitting(true);
    try {
      const user = await login({ email, password: DEMO_PASSWORD });
      navigate(ROLE_ROUTE[user.role] || "/customer", { replace: true });
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      {/* Brand Panel */}
      <div className="hidden flex-col justify-between bg-gradient-to-br from-slate-900 via-slate-900 to-rose-950 p-12 text-white lg:flex">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-rose-600 shadow-lg shadow-rose-900/50">
            <Flame className="h-6 w-6 text-white" />
          </div>
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight">DispatchX</h1>
            <p className="text-xs font-medium text-rose-400">Tomato Food Delivery Platform</p>
          </div>
        </div>

        <div className="max-w-lg space-y-6">
          <h2 className="text-4xl font-extrabold leading-tight">
            Smart Dispatch. Faster Delivery. Real-Time Intelligence.
          </h2>
          <p className="text-base text-slate-300">
            Built for Tomato&apos;s city-scale food delivery operations: asynchronous BullMQ dispatch,
            Redis GEO rider matching, 30-second offer expiry, concurrency-safe assignments, and live
            Socket.IO order tracking.
          </p>
          <div className="grid grid-cols-3 gap-4 pt-2">
            {[
              { value: "50K/day", label: "Target City Orders" },
              { value: "0", label: "Double Assignments" },
              { value: "30s", label: "Offer TTL Window" }
            ].map((stat) => (
              <div key={stat.label} className="rounded-2xl border border-white/10 bg-white/5 p-4">
                <p className="text-2xl font-extrabold text-rose-400">{stat.value}</p>
                <p className="mt-1 text-xs text-slate-300">{stat.label}</p>
              </div>
            ))}
          </div>
        </div>

        <p className="text-xs text-slate-400">
          React • Express • MongoDB • Redis GEO • BullMQ • Socket.IO • Razorpay
        </p>
      </div>

      {/* Form Panel */}
      <div className="flex items-center justify-center bg-slate-50 p-6 sm:p-10">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
          <div className="mb-6 flex items-center gap-2 lg:hidden">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-rose-600">
              <Flame className="h-5 w-5 text-white" />
            </div>
            <span className="text-xl font-extrabold text-slate-900">DispatchX</span>
          </div>

          <div className="mb-6 flex rounded-xl bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => {
                setMode("login");
                setError("");
              }}
              className={`flex-1 rounded-lg py-2 text-sm font-semibold transition ${
                mode === "login" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("register");
                setError("");
              }}
              className={`flex-1 rounded-lg py-2 text-sm font-semibold transition ${
                mode === "register" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"
              }`}
            >
              Create Account
            </button>
          </div>

          {error && (
            <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === "register" && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">Full Name</label>
                    <input
                      required
                      value={form.fullName}
                      onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-rose-500 focus:outline-none focus:ring-2 focus:ring-rose-200"
                      placeholder="Your full name"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">Username</label>
                    <input
                      required
                      value={form.username}
                      onChange={(e) => setForm({ ...form, username: e.target.value })}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-rose-500 focus:outline-none focus:ring-2 focus:ring-rose-200"
                      placeholder="username"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">Account Type</label>
                  <select
                    value={form.role}
                    onChange={(e) => setForm({ ...form, role: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-rose-500 focus:outline-none focus:ring-2 focus:ring-rose-200"
                  >
                    <option value="CUSTOMER">Customer</option>
                    <option value="RESTAURANT">Restaurant Partner</option>
                    <option value="RIDER">Delivery Rider</option>
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">Phone</label>
                    <input
                      value={form.phone}
                      onChange={(e) => setForm({ ...form, phone: e.target.value })}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                      placeholder="10-digit mobile"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">Address</label>
                    <input
                      required={form.role === "RESTAURANT"}
                      value={form.address}
                      onChange={(e) => setForm({ ...form, address: e.target.value })}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                      placeholder="Street, Area, City"
                    />
                  </div>
                </div>

                {form.role === "RESTAURANT" && (
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700">
                        Restaurant Name
                      </label>
                      <input
                        required
                        value={form.restaurantName}
                        onChange={(e) => setForm({ ...form, restaurantName: e.target.value })}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                        placeholder="Restaurant name"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700">Cuisine</label>
                      <input
                        required
                        value={form.cuisine}
                        onChange={(e) => setForm({ ...form, cuisine: e.target.value })}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                        placeholder="Indian, Pizza, etc."
                      />
                    </div>
                  </div>
                )}

                {form.role === "RIDER" && (
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700">Vehicle</label>
                      <select
                        value={form.vehicleType}
                        onChange={(e) => setForm({ ...form, vehicleType: e.target.value })}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                      >
                        <option value="BIKE">Bike</option>
                        <option value="SCOOTER">Scooter</option>
                        <option value="EV_SCOOTER">EV Scooter</option>
                        <option value="BICYCLE">Bicycle</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700">
                        Max Capacity
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={5}
                        value={form.maxCapacity}
                        onChange={(e) => setForm({ ...form, maxCapacity: Number(e.target.value) })}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                      />
                    </div>
                  </div>
                )}
              </>
            )}

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Email</label>
              <input
                type="email"
                required
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-rose-500 focus:outline-none focus:ring-2 focus:ring-rose-200"
                placeholder="you@example.com"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Password</label>
              <input
                type="password"
                required
                minLength={8}
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-rose-500 focus:outline-none focus:ring-2 focus:ring-rose-200"
                placeholder="Min 8 characters"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-xl bg-rose-600 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-rose-700 disabled:opacity-60"
            >
              {submitting ? "Please wait..." : mode === "login" ? "Sign In to DispatchX" : "Create Account"}
            </button>
          </form>

          {/* Direct one-click demo login buttons */}
          <div className="mt-6 border-t border-slate-200 pt-5">
            <p className="mb-3 text-center text-xs font-semibold text-slate-500">
              Try a Demo Account (One-Click Login)
            </p>
            <div className="grid grid-cols-3 gap-2">
              {DEMO_USERS.map((demo) => {
                const Icon = demo.icon;
                return (
                  <button
                    key={demo.email}
                    type="button"
                    disabled={submitting}
                    onClick={() => handleDemoLogin(demo.email)}
                    className={`flex flex-col items-center gap-1 rounded-xl border px-2 py-2.5 text-center transition disabled:opacity-60 ${demo.style}`}
                  >
                    <Icon className="h-4 w-4" />
                    <span className="text-xs font-bold">{demo.label}</span>
                  </button>
                );
              })}
            </div>
            <p className="mt-2.5 text-center text-[11px] text-slate-400">
              More accounts in DEMO_ACCOUNTS.md (Admin signs in with private credentials)
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
