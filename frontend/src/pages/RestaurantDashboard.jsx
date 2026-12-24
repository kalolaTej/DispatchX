import { useState, useEffect, useCallback } from "react";
import {
  ClipboardList,
  UtensilsCrossed,
  History,
  Check,
  PackageCheck,
  X,
  Plus,
  Trash2,
  MapPin,
  LocateFixed,
  Save
} from "lucide-react";
import Layout from "../components/Layout.jsx";
import StatusBadge from "../components/StatusBadge.jsx";
import LiveMap from "../components/LiveMap.jsx";
import api, { getErrorMessage } from "../api/client.js";
import { getSocket } from "../utils/socket.js";
import { useAuth } from "../context/AuthContext.jsx";

export default function RestaurantDashboard() {
  const { restaurant, setRestaurant } = useAuth();
  const [tab, setTab] = useState("orders");
  const [orders, setOrders] = useState([]);
  const [menuItems, setMenuItems] = useState([]);
  const [toast, setToast] = useState({ msg: "", type: "info" });
  const [newItem, setNewItem] = useState({ name: "", category: "Mains", price: "", isVeg: true });
  const [restAddress, setRestAddress] = useState(restaurant?.address || "");
  const [restLocation, setRestLocation] = useState({
    lat: restaurant?.location?.lat ?? 23.0225,
    lng: restaurant?.location?.lng ?? 72.5714
  });
  const [locLoading, setLocLoading] = useState(false);
  const [mapFocusKey, setMapFocusKey] = useState(0);

  const showToast = (msg, type = "info") => {
    setToast({ msg, type });
    setTimeout(() => setToast({ msg: "", type: "info" }), 4000);
  };

  const fetchProfileAndMenu = useCallback(async () => {
    try {
      const res = await api.get("/api/restaurants/me/profile");
      const r = res.data?.data?.restaurant;
      setRestaurant(r);
      if (r) {
        setRestAddress(r.address || "");
        if (r.location?.lat !== undefined && r.location?.lng !== undefined) {
          setRestLocation({ lat: Number(r.location.lat), lng: Number(r.location.lng) });
        }
      }
      setMenuItems(res.data?.data?.menuItems || []);
    } catch (err) {
      showToast(getErrorMessage(err), "error");
    }
  }, [setRestaurant]);

  const fetchOrders = useCallback(async () => {
    try {
      const res = await api.get("/api/orders", { params: { limit: 100 } });
      setOrders(res.data?.data?.orders || []);
    } catch (err) {
      showToast(getErrorMessage(err), "error");
    }
  }, []);

  useEffect(() => {
    fetchProfileAndMenu();
    fetchOrders();
  }, [fetchProfileAndMenu, fetchOrders]);

  useEffect(() => {
    const restId = restaurant?._id || restaurant?.id;
    if (!restId) return;
    const socket = getSocket();
    socket.emit("join:restaurant", restId);
    const onUpdate = () => fetchOrders();
    socket.on("order:updated", onUpdate);
    return () => {
      socket.off("order:updated", onUpdate);
    };
  }, [restaurant?._id, restaurant?.id, fetchOrders]);

  const updateOrderStatus = async (orderId, status) => {
    try {
      await api.post(`/api/orders/${orderId}/status`, { status });
      await fetchOrders();
      showToast(
        status === "READY"
          ? "Order marked READY! BullMQ async rider dispatch triggered."
          : `Order updated to ${status}.`,
        "success"
      );
    } catch (err) {
      showToast(getErrorMessage(err), "error");
    }
  };

  const addMenuItem = async (e) => {
    e.preventDefault();
    try {
      await api.post(`/api/restaurants/${restaurant._id}/menu`, {
        ...newItem,
        price: Number(newItem.price)
      });
      setNewItem({ name: "", category: "Mains", price: "", isVeg: true });
      await fetchProfileAndMenu();
      showToast("Menu item added.", "success");
    } catch (err) {
      showToast(getErrorMessage(err), "error");
    }
  };

  const toggleMenuAvailability = async (item) => {
    try {
      await api.patch(`/api/menu/${item._id}`, { isAvailable: !item.isAvailable });
      await fetchProfileAndMenu();
    } catch (err) {
      showToast(getErrorMessage(err), "error");
    }
  };

  const deleteMenuItem = async (itemId) => {
    try {
      await api.delete(`/api/menu/${itemId}`);
      await fetchProfileAndMenu();
      showToast("Menu item removed.", "success");
    } catch (err) {
      showToast(getErrorMessage(err), "error");
    }
  };

  const fillAddressFromCoords = async (lat, lng) => {
    try {
      const resp = await fetch(
        `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}`
      );
      if (!resp.ok) return;
      const data = await resp.json();
      if (data?.display_name) {
        setRestAddress(data.display_name);
      }
    } catch {
      // ignore if reverse geocode fails
    }
  };

  const useCurrentLocation = () => {
    if (!navigator.geolocation) {
      showToast("GPS not supported in this browser. Click the map instead.", "error");
      return;
    }
    setLocLoading(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        setRestLocation({ lat, lng });
        setMapFocusKey((k) => k + 1);
        await fillAddressFromCoords(lat, lng);
        setLocLoading(false);
        showToast("Current GPS captured! Click Save Location to persist it.", "success");
      },
      () => {
        setLocLoading(false);
        showToast("Location permission blocked. Click the map to place your pin.", "error");
      },
      { enableHighAccuracy: true, timeout: 6000, maximumAge: 0 }
    );
  };

  const handleMapPick = async ({ lat, lng }) => {
    setRestLocation({ lat, lng });
    await fillAddressFromCoords(lat, lng);
  };

  const saveRestaurantLocation = async () => {
    if (!restaurant?._id) return;
    const lat = Number(restLocation.lat);
    const lng = Number(restLocation.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      showToast("Please select valid latitude and longitude.", "error");
      return;
    }
    if (!restAddress.trim()) {
      showToast("Please enter the restaurant address.", "error");
      return;
    }
    setLocLoading(true);
    try {
      const res = await api.patch(`/api/restaurants/${restaurant._id}`, {
        address: restAddress.trim(),
        location: { lat, lng }
      });
      setRestaurant(res.data?.data);
      showToast("Restaurant location saved! Riders will now route straight here.", "success");
    } catch (err) {
      showToast(getErrorMessage(err), "error");
    } finally {
      setLocLoading(false);
    }
  };

  const activeOrders = orders.filter((o) => !["DELIVERED", "CANCELLED"].includes(o.status));
  const historyOrders = orders.filter((o) => ["DELIVERED", "CANCELLED"].includes(o.status));

  const navItems = [
    { id: "orders", label: "Active Orders", icon: ClipboardList, badge: activeOrders.length },
    { id: "menu", label: "Menu Manager", icon: UtensilsCrossed },
    { id: "location", label: "Restaurant Location", icon: MapPin },
    { id: "history", label: "Order History", icon: History }
  ];

  return (
    <Layout
      title={restaurant?.name || "Restaurant Dashboard"}
      subtitle={restaurant?.address || "Manage incoming orders and trigger rider dispatch"}
      navItems={navItems}
      activeTab={tab}
      onTabChange={setTab}
    >
      {toast.msg && (
        <div
          className={`mb-4 rounded-xl border px-4 py-3 text-sm font-medium ${
            toast.type === "error"
              ? "border-rose-200 bg-rose-50 text-rose-700"
              : "border-emerald-200 bg-emerald-50 text-emerald-700"
          }`}
        >
          {toast.msg}
        </div>
      )}

      {tab === "orders" && (
        <div className="grid gap-4 md:grid-cols-2">
          {activeOrders.map((o) => (
            <div key={o.id} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-xs font-bold text-slate-500">{o.orderCode}</p>
                  <p className="text-base font-extrabold text-slate-900">
                    {o.customer?.fullName || "Customer"} • ₹{o.total}
                  </p>
                </div>
                <div className="flex flex-col items-end gap-1">
                  <StatusBadge value={o.status} />
                  <StatusBadge value={o.paymentStatus} />
                </div>
              </div>

              <ul className="mt-3 space-y-1 rounded-xl bg-slate-50 p-3 text-xs text-slate-700">
                {o.items.map((item, idx) => (
                  <li key={idx} className="flex justify-between">
                    <span>
                      {item.quantity}x {item.name}
                    </span>
                    <span className="font-semibold">₹{item.price * item.quantity}</span>
                  </li>
                ))}
              </ul>

              <div className="mt-3 text-xs text-slate-600">
                <strong>Delivery:</strong> {o.deliveryAddress}
                {o.assignedRider ? (
                  <p className="mt-1 font-semibold text-emerald-700">
                    Assigned Rider: {o.assignedRider.name} ({o.assignedRider.vehicleNumber})
                  </p>
                ) : o.status === "READY" ? (
                  <p className="mt-1 font-semibold text-amber-700">
                    Searching for nearest eligible rider...
                  </p>
                ) : null}
              </div>

              <div className="mt-4 flex flex-wrap gap-2">
                {o.status === "PLACED" && (
                  <>
                    <button
                      type="button"
                      disabled={o.paymentStatus !== "SUCCEEDED"}
                      onClick={() => updateOrderStatus(o.id, "ACCEPTED")}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700 disabled:bg-slate-300"
                    >
                      <Check className="h-3.5 w-3.5" />
                      {o.paymentStatus === "SUCCEEDED" ? "Accept Order" : "Awaiting Payment"}
                    </button>
                    <button
                      type="button"
                      onClick={() => updateOrderStatus(o.id, "CANCELLED")}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 px-3 py-2 text-xs font-bold text-rose-600 hover:bg-rose-50"
                    >
                      <X className="h-3.5 w-3.5" />
                      Reject
                    </button>
                  </>
                )}
                {o.status === "ACCEPTED" && (
                  <button
                    type="button"
                    onClick={() => updateOrderStatus(o.id, "READY")}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-bold text-white hover:bg-amber-600"
                  >
                    <PackageCheck className="h-3.5 w-3.5" />
                    Mark READY &amp; Dispatch Rider
                  </button>
                )}
              </div>
            </div>
          ))}
          {activeOrders.length === 0 && (
            <div className="col-span-full rounded-2xl border border-dashed border-slate-300 bg-white p-12 text-center text-sm text-slate-500">
              No active incoming orders right now.
            </div>
          )}
        </div>
      )}

      {tab === "menu" && (
        <div className="space-y-6">
          <form
            onSubmit={addMenuItem}
            className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:grid-cols-5"
          >
            <input
              required
              placeholder="Dish name"
              value={newItem.name}
              onChange={(e) => setNewItem({ ...newItem, name: e.target.value })}
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm sm:col-span-2"
            />
            <input
              placeholder="Category"
              value={newItem.category}
              onChange={(e) => setNewItem({ ...newItem, category: e.target.value })}
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <input
              required
              type="number"
              min={1}
              placeholder="Price (₹)"
              value={newItem.price}
              onChange={(e) => setNewItem({ ...newItem, price: e.target.value })}
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-sm font-bold text-white hover:bg-rose-700"
            >
              <Plus className="h-4 w-4" /> Add Item
            </button>
          </form>

          <div className="grid gap-3 md:grid-cols-2">
            {menuItems.map((item) => (
              <div
                key={item._id}
                className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
              >
                <div>
                  <p className="font-bold text-slate-900">{item.name}</p>
                  <p className="text-xs text-slate-500">
                    {item.category} • ₹{item.price}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => toggleMenuAvailability(item)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-bold ${
                      item.isAvailable
                        ? "bg-emerald-50 text-emerald-700"
                        : "bg-slate-100 text-slate-500"
                    }`}
                  >
                    {item.isAvailable ? "In Stock" : "Paused"}
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteMenuItem(item._id)}
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === "location" && (
        <div className="mx-auto max-w-3xl space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-bold text-slate-900">Set Restaurant Pickup Location</h2>
              <p className="text-xs text-slate-500">
                Click the map or use GPS so riders get the exact road path to your kitchen.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={locLoading}
                onClick={useCurrentLocation}
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-60"
              >
                <LocateFixed className="h-3.5 w-3.5" />
                {locLoading ? "Locating..." : "Use My GPS"}
              </button>
              <button
                type="button"
                disabled={locLoading}
                onClick={saveRestaurantLocation}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-60"
              >
                <Save className="h-3.5 w-3.5" />
                Save Location
              </button>
            </div>
          </div>

          <LiveMap
            fitKey={`rest-picker-${restaurant?._id || "self"}-${mapFocusKey}`}
            height="320px"
            center={[Number(restLocation.lat) || 23.0225, Number(restLocation.lng) || 72.5714]}
            restaurant={{
              lat: Number(restLocation.lat),
              lng: Number(restLocation.lng),
              name: restaurant?.name || "Your Restaurant"
            }}
            onMapClick={handleMapPick}
          />

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Restaurant Address</label>
            <input
              required
              placeholder="Shop no, Building, Street, Area, City"
              value={restAddress}
              onChange={(e) => setRestAddress(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Latitude</label>
              <input
                type="number"
                step="0.000001"
                value={restLocation.lat}
                onChange={(e) => setRestLocation((prev) => ({ ...prev, lat: e.target.value }))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Longitude</label>
              <input
                type="number"
                step="0.000001"
                value={restLocation.lng}
                onChange={(e) => setRestLocation((prev) => ({ ...prev, lng: e.target.value }))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>
        </div>
      )}

      {tab === "history" && (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Order</th>
                <th className="px-4 py-3">Customer</th>
                <th className="px-4 py-3">Total</th>
                <th className="px-4 py-3">Rider</th>
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {historyOrders.map((o) => (
                <tr key={o.id}>
                  <td className="px-4 py-3 font-semibold">{o.orderCode}</td>
                  <td className="px-4 py-3">{o.customer?.fullName || "Customer"}</td>
                  <td className="px-4 py-3 font-bold">₹{o.total}</td>
                  <td className="px-4 py-3 text-xs text-slate-500">{o.assignedRider?.name || "—"}</td>
                  <td className="px-4 py-3">
                    <StatusBadge value={o.status} />
                  </td>
                </tr>
              ))}
              {historyOrders.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-slate-500">
                    No completed or cancelled orders yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </Layout>
  );
}
