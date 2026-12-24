import { useState, useEffect, useCallback } from "react";
import {
  UtensilsCrossed,
  ShoppingCart,
  MapPin,
  Bot,
  History,
  Plus,
  Minus,
  Trash2,
  CreditCard,
  Send,
  Star,
  Clock,
  CheckCircle2,
  XCircle,
  LocateFixed,
  Save
} from "lucide-react";
import Layout from "../components/Layout.jsx";
import StatusBadge from "../components/StatusBadge.jsx";
import LiveMap from "../components/LiveMap.jsx";
import ConfirmDialog from "../components/ConfirmDialog.jsx";
import PaymentModal from "../components/PaymentModal.jsx";
import api, { getErrorMessage } from "../api/client.js";
import { getSocket } from "../utils/socket.js";
import { useAuth } from "../context/AuthContext.jsx";

const STEPS = ["PLACED", "ACCEPTED", "READY", "PICKED_UP", "DELIVERED"];

export default function CustomerDashboard() {
  const { user, setUser } = useAuth();
  const [tab, setTab] = useState("browse");
  const [restaurants, setRestaurants] = useState([]);
  const [selectedRest, setSelectedRest] = useState(null);
  const [menuItems, setMenuItems] = useState([]);
  const [search, setSearch] = useState("");
  const [cart, setCart] = useState([]);
  const [deliveryAddress, setDeliveryAddress] = useState(user?.address || "");
  const [deliveryLocation, setDeliveryLocation] = useState({
    lat: user?.location?.lat ?? 23.0225,
    lng: user?.location?.lng ?? 72.5714
  });
  const [locLoading, setLocLoading] = useState(false);
  const [mapFocusKey, setMapFocusKey] = useState(0);
  const [orders, setOrders] = useState([]);
  const [activeOrder, setActiveOrder] = useState(null);
  const [riderLocation, setRiderLocation] = useState(null);
  const [lastLocUpdatedAt, setLastLocUpdatedAt] = useState(null);
  const [routeInfo, setRouteInfo] = useState(null);
  const [cancelTarget, setCancelTarget] = useState(null);
  const [payTarget, setPayTarget] = useState(null);
  const [toast, setToast] = useState({ msg: "", type: "info" });
  const [loading, setLoading] = useState(false);

  // AI Support chat state
  const [chatInput, setChatInput] = useState("");
  const [chatMessages, setChatMessages] = useState([
    {
      role: "assistant",
      text: "Hi! I'm DispatchX AI Support for Tomato. Ask me about your order status, why it might be delayed, where your rider is, or your ETA — I fetch live data directly from our system."
    }
  ]);
  const [chatLoading, setChatLoading] = useState(false);

  const showToast = (msg, type = "info") => {
    setToast({ msg, type });
    setTimeout(() => setToast({ msg: "", type: "info" }), 4000);
  };

  const fetchRestaurants = useCallback(async () => {
    try {
      const res = await api.get("/api/restaurants", { params: { search } });
      setRestaurants(res.data?.data || []);
    } catch (err) {
      showToast(getErrorMessage(err), "error");
    }
  }, [search]);

  const fetchOrders = useCallback(async () => {
    try {
      const res = await api.get("/api/orders", { params: { limit: 50 } });
      const list = res.data?.data?.orders || [];
      setOrders(list);
      setActiveOrder((prev) => {
        if (prev) {
          return list.find((o) => o.id === prev.id) || list[0] || null;
        }
        return list.find((o) => !["DELIVERED", "CANCELLED"].includes(o.status)) || list[0] || null;
      });
    } catch (err) {
      showToast(getErrorMessage(err), "error");
    }
  }, []);

  const fetchOrderDetail = useCallback(async (orderId) => {
    if (!orderId) return;
    try {
      const res = await api.get(`/api/orders/${orderId}`);
      const detail = res.data?.data;
      if (detail) {
        setActiveOrder(detail);
        if (detail.riderLocation?.lat && detail.riderLocation?.lng) {
          setRiderLocation(detail.riderLocation);
          setLastLocUpdatedAt(
            detail.riderLocation.updatedAt
              ? new Date(detail.riderLocation.updatedAt).toLocaleTimeString()
              : new Date().toLocaleTimeString()
          );
        } else {
          setRiderLocation(null);
        }
      }
    } catch {
      // ignore transient errors
    }
  }, []);

  useEffect(() => {
    fetchRestaurants();
  }, [fetchRestaurants]);

  useEffect(() => {
    fetchOrders();
  }, [fetchOrders]);

  // Keep local address & coordinates synced when user profile loads
  useEffect(() => {
    if (user?.address && !deliveryAddress) {
      setDeliveryAddress(user.address);
    }
    if (user?.location?.lat && user?.location?.lng) {
      setDeliveryLocation({
        lat: Number(user.location.lat),
        lng: Number(user.location.lng)
      });
    }
  }, [user?.address, user?.location?.lat, user?.location?.lng]);

  // Reverse-geocode lat/lng into a readable address via OpenStreetMap (safe fallback if offline)
  const fillAddressFromCoords = async (lat, lng) => {
    try {
      const resp = await fetch(
        `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}`
      );
      if (!resp.ok) return;
      const data = await resp.json();
      if (data?.display_name) {
        setDeliveryAddress(data.display_name);
      }
    } catch {
      // ignore — user can type address manually
    }
  };

  const useCurrentLocation = () => {
    if (!navigator.geolocation) {
      showToast("GPS is not supported in this browser. Click the map to set your location.", "error");
      return;
    }
    setLocLoading(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        setDeliveryLocation({ lat, lng });
        setMapFocusKey((k) => k + 1);
        await fillAddressFromCoords(lat, lng);
        setLocLoading(false);
        showToast("Current GPS location captured! Click Save Location to remember it.", "success");
      },
      () => {
        setLocLoading(false);
        showToast("Location permission denied. Click directly on the map or enter coordinates.", "error");
      },
      { enableHighAccuracy: true, timeout: 6000, maximumAge: 0 }
    );
  };

  const handleMapPick = async ({ lat, lng }) => {
    setDeliveryLocation({ lat, lng });
    await fillAddressFromCoords(lat, lng);
  };

  const saveMyLocation = async () => {
    const lat = Number(deliveryLocation.lat);
    const lng = Number(deliveryLocation.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      showToast("Please choose a valid latitude and longitude.", "error");
      return;
    }
    setLocLoading(true);
    try {
      const res = await api.patch("/api/auth/location", {
        address: deliveryAddress.trim(),
        location: { lat, lng }
      });
      if (res.data?.data?.user) {
        setUser(res.data.data.user);
      }
      showToast("Your delivery location has been saved!", "success");
    } catch (err) {
      showToast(getErrorMessage(err), "error");
    } finally {
      setLocLoading(false);
    }
  };

  // Socket.IO live tracking for the active order
  useEffect(() => {
    if (!activeOrder?.id) return;
    const socket = getSocket();
    socket.emit("join:order", activeOrder.id);

    const handleOrderUpdated = (payload) => {
      if (payload.orderId === activeOrder.id) {
        fetchOrderDetail(activeOrder.id);
        fetchOrders();
      }
    };

    const handleRiderLoc = (payload) => {
      if (payload.orderId === activeOrder.id) {
        setRiderLocation({ lat: payload.lat, lng: payload.lng, name: activeOrder.assignedRider?.name });
        setLastLocUpdatedAt(new Date().toLocaleTimeString());
        if (payload.etaMinutes !== null && payload.etaMinutes !== undefined) {
          setActiveOrder((prev) => (prev ? { ...prev, etaMinutes: payload.etaMinutes } : prev));
        }
      }
    };

    socket.on("order:updated", handleOrderUpdated);
    socket.on("rider:location", handleRiderLoc);

    return () => {
      socket.emit("leave:order", activeOrder.id);
      socket.off("order:updated", handleOrderUpdated);
      socket.off("rider:location", handleRiderLoc);
    };
  }, [activeOrder?.id, activeOrder?.assignedRider?.name, fetchOrderDetail, fetchOrders]);

  // Simple 5-second polling fallback so rider location & ETA ALWAYS update even if socket drops
  useEffect(() => {
    if (!activeOrder?.id) return;
    if (["DELIVERED", "CANCELLED"].includes(activeOrder.status)) return;

    fetchOrderDetail(activeOrder.id);
    const timer = setInterval(() => {
      fetchOrderDetail(activeOrder.id);
    }, 5000);

    return () => clearInterval(timer);
  }, [activeOrder?.id, activeOrder?.status, fetchOrderDetail]);

  const openRestaurant = async (rest) => {
    setSelectedRest(rest);
    try {
      const res = await api.get(`/api/restaurants/${rest._id}`);
      setMenuItems(res.data?.data?.menuItems || []);
    } catch (err) {
      showToast(getErrorMessage(err), "error");
    }
  };

  const addToCart = (item) => {
    if (cart.length > 0 && cart[0].restaurantId !== selectedRest._id) {
      showToast("Cart cleared to switch to the selected restaurant.", "info");
      setCart([{ ...item, restaurantId: selectedRest._id, restaurantName: selectedRest.name, quantity: 1 }]);
      return;
    }
    setCart((prev) => {
      const exists = prev.find((c) => c._id === item._id);
      if (exists) {
        return prev.map((c) => (c._id === item._id ? { ...c, quantity: c.quantity + 1 } : c));
      }
      return [...prev, { ...item, restaurantId: selectedRest._id, restaurantName: selectedRest.name, quantity: 1 }];
    });
  };

  const updateQty = (id, delta) => {
    setCart((prev) =>
      prev
        .map((c) => (c._id === id ? { ...c, quantity: c.quantity + delta } : c))
        .filter((c) => c.quantity > 0)
    );
  };

  const subtotal = cart.reduce((sum, c) => sum + c.price * c.quantity, 0);
  const deliveryFee = cart.length > 0 ? 40 : 0;
  const total = subtotal + deliveryFee;

  const placeOrder = async () => {
    if (cart.length === 0) return;
    if (!deliveryAddress.trim()) {
      showToast("Please enter a delivery address.", "error");
      return;
    }
    const lat = Number(deliveryLocation.lat);
    const lng = Number(deliveryLocation.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      showToast("Please set your exact delivery pin on the map or using GPS.", "error");
      return;
    }
    setLoading(true);
    try {
      const idempotencyKey = `web_${user._id}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const res = await api.post(
        "/api/orders",
        {
          restaurantId: cart[0].restaurantId,
          deliveryAddress: deliveryAddress.trim(),
          deliveryLocation: { lat, lng },
          items: cart.map((c) => ({ menuItemId: c._id, quantity: c.quantity }))
        },
        { headers: { "Idempotency-Key": idempotencyKey } }
      );
      const newOrder = res.data?.data;
      setCart([]);
      setActiveOrder(newOrder);
      await fetchOrders();
      await fetchOrderDetail(newOrder.id);
      setTab("track");
      showToast("Order placed! Complete payment so the restaurant can accept.", "success");
    } catch (err) {
      showToast(getErrorMessage(err), "error");
    } finally {
      setLoading(false);
    }
  };

  const handlePaymentSuccess = async (message) => {
    const paidOrderId = payTarget?.id;
    setPayTarget(null);
    await fetchOrders();
    if (paidOrderId) await fetchOrderDetail(paidOrderId);
    showToast(message, "success");
  };

  const cancelOrder = async () => {
    if (!cancelTarget) return;
    try {
      await api.post(`/api/orders/${cancelTarget}/status`, {
        status: "CANCELLED",
        reason: "Cancelled by customer"
      });
      await fetchOrders();
      await fetchOrderDetail(cancelTarget);
      showToast("Order cancelled successfully.", "success");
    } catch (err) {
      showToast(getErrorMessage(err), "error");
    } finally {
      setCancelTarget(null);
    }
  };

  const sendSupportQuestion = async (questionText) => {
    const q = (questionText || chatInput).trim();
    if (!q) return;
    setChatMessages((prev) => [...prev, { role: "user", text: q }]);
    setChatInput("");
    setChatLoading(true);
    try {
      const res = await api.post("/api/support/ask", {
        question: q,
        orderId: activeOrder?.id || undefined
      });
      const result = res.data?.data;
      setChatMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          text: result?.answer || "No answer returned.",
          meta: `Mode: ${result?.mode} • Tools: ${(result?.toolsUsed || []).join(", ")}`
        }
      ]);
    } catch (err) {
      setChatMessages((prev) => [
        ...prev,
        { role: "assistant", text: `Error: ${getErrorMessage(err)}` }
      ]);
    } finally {
      setChatLoading(false);
    }
  };

  const cartCount = cart.reduce((s, c) => s + c.quantity, 0);

  const navItems = [
    { id: "browse", label: "Browse Food", icon: UtensilsCrossed },
    { id: "location", label: "My Location", icon: LocateFixed },
    { id: "cart", label: "Your Cart", icon: ShoppingCart, badge: cartCount },
    { id: "track", label: "Live Tracking", icon: MapPin },
    { id: "orders", label: "Order History", icon: History },
    { id: "support", label: "AI Support", icon: Bot }
  ];

  // Simple reusable delivery location picker shown in both My Location and Cart
  const renderLocationPicker = () => (
    <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-bold text-slate-900">Your Delivery Location Pin</p>
          <p className="text-xs text-slate-500">
            Click anywhere on the map or use your device GPS to set your exact drop point.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={locLoading}
            onClick={useCurrentLocation}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-60"
          >
            <LocateFixed className="h-3.5 w-3.5" />
            {locLoading ? "Locating..." : "Use My GPS"}
          </button>
          <button
            type="button"
            disabled={locLoading}
            onClick={saveMyLocation}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-700 hover:bg-emerald-100 disabled:opacity-60"
          >
            <Save className="h-3.5 w-3.5" />
            Save Location
          </button>
        </div>
      </div>

      <LiveMap
        fitKey={`picker-${user?._id || "cust"}-${mapFocusKey}`}
        height="240px"
        center={[Number(deliveryLocation.lat) || 23.0225, Number(deliveryLocation.lng) || 72.5714]}
        customer={{
          lat: Number(deliveryLocation.lat),
          lng: Number(deliveryLocation.lng),
          address: deliveryAddress || "Selected drop pin"
        }}
        onMapClick={handleMapPick}
      />

      <div>
        <label className="mb-1 block text-xs font-semibold text-slate-700">Delivery Address</label>
        <input
          required
          placeholder="House/Flat, Street, Area, City"
          value={deliveryAddress}
          onChange={(e) => setDeliveryAddress(e.target.value)}
          className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
        />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">Latitude</label>
          <input
            type="number"
            step="0.000001"
            value={deliveryLocation.lat}
            onChange={(e) => setDeliveryLocation((prev) => ({ ...prev, lat: e.target.value }))}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">Longitude</label>
          <input
            type="number"
            step="0.000001"
            value={deliveryLocation.lng}
            onChange={(e) => setDeliveryLocation((prev) => ({ ...prev, lng: e.target.value }))}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
          />
        </div>
      </div>
    </div>
  );

  const activeStepIdx = activeOrder ? STEPS.indexOf(activeOrder.status) : -1;

  return (
    <Layout
      title="Tomato Customer Hub"
      subtitle="Order food, verify payment, track your rider live, and ask AI support"
      navItems={navItems}
      activeTab={tab}
      onTabChange={(t) => {
        setTab(t);
        if (t === "track" && activeOrder?.id) fetchOrderDetail(activeOrder.id);
      }}
    >
      {toast.msg && (
        <div
          className={`mb-4 rounded-xl border px-4 py-3 text-sm font-medium ${
            toast.type === "error"
              ? "border-rose-200 bg-rose-50 text-rose-700"
              : toast.type === "success"
                ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                : "border-blue-200 bg-blue-50 text-blue-700"
          }`}
        >
          {toast.msg}
        </div>
      )}

      {/* BROWSE TAB */}
      {tab === "browse" && (
        <div className="space-y-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search Tomato restaurants or cuisines..."
              className="w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm shadow-sm focus:border-rose-500 focus:outline-none sm:max-w-md"
            />
            {cartCount > 0 && (
              <button
                type="button"
                onClick={() => setTab("cart")}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-rose-700"
              >
                <ShoppingCart className="h-4 w-4" />
                View Cart ({cartCount}) • ₹{total}
              </button>
            )}
          </div>

          {!selectedRest ? (
            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {restaurants.map((rest) => (
                <button
                  key={rest._id}
                  type="button"
                  onClick={() => openRestaurant(rest)}
                  className="group overflow-hidden rounded-2xl border border-slate-200 bg-white text-left shadow-sm transition hover:-translate-y-0.5 hover:border-rose-300 hover:shadow-md"
                >
                  <div className="flex h-32 items-end justify-between bg-gradient-to-br from-rose-500 via-orange-500 to-amber-400 p-4 text-white">
                    <span className="rounded-full bg-white/20 px-3 py-1 text-xs font-bold backdrop-blur">
                      {rest.cuisine}
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-full bg-slate-900/70 px-2.5 py-1 text-xs font-bold">
                      <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
                      {rest.rating?.toFixed(1) || "4.4"}
                    </span>
                  </div>
                  <div className="p-4">
                    <h3 className="text-base font-bold text-slate-900 group-hover:text-rose-600">
                      {rest.name}
                    </h3>
                    <p className="mt-1 line-clamp-2 text-xs text-slate-500">{rest.description}</p>
                    <div className="mt-3 flex items-center justify-between text-xs text-slate-600">
                      <span className="truncate">{rest.address}</span>
                      <span className="ml-2 inline-flex shrink-0 items-center gap-1 font-semibold text-slate-700">
                        <Clock className="h-3.5 w-3.5" />
                        {rest.prepTimeMinutes}m
                      </span>
                    </div>
                  </div>
                </button>
              ))}
              {restaurants.length === 0 && (
                <p className="col-span-full py-12 text-center text-sm text-slate-500">
                  No restaurants are listed yet. Register as a Restaurant Partner to add your kitchen and menu.
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              <button
                type="button"
                onClick={() => setSelectedRest(null)}
                className="text-sm font-semibold text-rose-600 hover:underline"
              >
                ← Back to all restaurants
              </button>

              <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
                <h2 className="text-2xl font-extrabold text-slate-900">{selectedRest.name}</h2>
                <p className="mt-1 text-sm text-slate-600">
                  {selectedRest.cuisine} • {selectedRest.address} • Prep ~{selectedRest.prepTimeMinutes} mins
                </p>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                {menuItems.map((item) => {
                  const inCart = cart.find((c) => c._id === item._id);
                  return (
                    <div
                      key={item._id}
                      className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
                    >
                      <div className="pr-4">
                        <div className="flex items-center gap-2">
                          <span
                            className={`h-3 w-3 rounded-sm border ${
                              item.isVeg ? "border-emerald-600 bg-emerald-500" : "border-rose-600 bg-rose-500"
                            }`}
                          />
                          <h4 className="font-bold text-slate-900">{item.name}</h4>
                        </div>
                        <p className="mt-1 text-xs text-slate-500">{item.category}</p>
                        <p className="mt-2 text-sm font-extrabold text-slate-900">₹{item.price}</p>
                      </div>
                      {inCart ? (
                        <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-2 py-1">
                          <button type="button" onClick={() => updateQty(item._id, -1)} className="p-1 text-rose-700">
                            <Minus className="h-3.5 w-3.5" />
                          </button>
                          <span className="min-w-[20px] text-center text-sm font-bold text-rose-700">
                            {inCart.quantity}
                          </span>
                          <button type="button" onClick={() => updateQty(item._id, 1)} className="p-1 text-rose-700">
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={!item.isAvailable}
                          onClick={() => addToCart(item)}
                          className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white hover:bg-rose-700 disabled:bg-slate-300"
                        >
                          {item.isAvailable ? "Add +" : "Unavailable"}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* MY LOCATION TAB */}
      {tab === "location" && (
        <div className="mx-auto max-w-3xl rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="mb-1 text-xl font-bold text-slate-900">Manage Delivery Location</h2>
          <p className="mb-4 text-xs text-slate-500">
            Orders you place will use this exact pin so riders navigate straight to your doorstep.
          </p>
          {renderLocationPicker()}
        </div>
      )}

      {/* CART TAB */}
      {tab === "cart" && (
        <div className="mx-auto max-w-2xl rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-xl font-bold text-slate-900">Your Tomato Cart</h2>
          {cart.length === 0 ? (
            <div className="py-12 text-center">
              <p className="text-sm text-slate-500">Your cart is empty.</p>
              <button
                type="button"
                onClick={() => setTab("browse")}
                className="mt-4 rounded-xl bg-rose-600 px-5 py-2.5 text-sm font-bold text-white"
              >
                Explore Restaurants
              </button>
            </div>
          ) : (
            <div className="mt-4 space-y-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-rose-600">
                From {cart[0].restaurantName}
              </p>
              {cart.map((item) => (
                <div key={item._id} className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <div>
                    <p className="font-semibold text-slate-900">{item.name}</p>
                    <p className="text-xs text-slate-500">₹{item.price} each</p>
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="flex items-center gap-2 rounded-lg border border-slate-200 px-2 py-1">
                      <button type="button" onClick={() => updateQty(item._id, -1)}>
                        <Minus className="h-3.5 w-3.5" />
                      </button>
                      <span className="text-sm font-bold">{item.quantity}</span>
                      <button type="button" onClick={() => updateQty(item._id, 1)}>
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <p className="w-16 text-right font-bold">₹{item.price * item.quantity}</p>
                    <button
                      type="button"
                      onClick={() => updateQty(item._id, -item.quantity)}
                      className="text-slate-400 hover:text-rose-600"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}

              {renderLocationPicker()}

              <div className="space-y-1.5 rounded-xl bg-slate-50 p-4 text-sm">
                <div className="flex justify-between text-slate-600">
                  <span>Subtotal</span>
                  <span>₹{subtotal}</span>
                </div>
                <div className="flex justify-between text-slate-600">
                  <span>Delivery Fee</span>
                  <span>₹{deliveryFee}</span>
                </div>
                <div className="flex justify-between border-t border-slate-200 pt-2 text-base font-extrabold text-slate-900">
                  <span>Total</span>
                  <span>₹{total}</span>
                </div>
              </div>

              <button
                type="button"
                disabled={loading}
                onClick={placeOrder}
                className="w-full rounded-xl bg-rose-600 py-3 text-sm font-bold text-white shadow-sm hover:bg-rose-700 disabled:opacity-60"
              >
                {loading ? "Placing order..." : `Place Tomato Order • ₹${total}`}
              </button>
            </div>
          )}
        </div>
      )}

      {/* LIVE TRACKING TAB */}
      {tab === "track" && (
        <div className="space-y-6">
          {!activeOrder ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center">
              <p className="text-sm text-slate-500">No active orders yet. Place an order to track it live!</p>
            </div>
          ) : (
            <>
              <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Order {activeOrder.orderCode}
                    </p>
                    <h2 className="text-xl font-extrabold text-slate-900">
                      {activeOrder.restaurant?.name || "Tomato Restaurant"}
                    </h2>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <StatusBadge value={activeOrder.status} />
                      <StatusBadge value={activeOrder.paymentStatus} />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    {activeOrder.etaMinutes !== null &&
                      !["DELIVERED", "CANCELLED"].includes(activeOrder.status) && (
                        <div className="rounded-xl bg-rose-50 px-4 py-2 text-center">
                          <p className="text-[11px] font-semibold text-rose-600">EST. ARRIVAL</p>
                          <p className="text-xl font-extrabold text-rose-700">{activeOrder.etaMinutes} min</p>
                        </div>
                      )}
                    {activeOrder.paymentStatus !== "SUCCEEDED" && activeOrder.status !== "CANCELLED" && (
                      <button
                        type="button"
                        disabled={loading}
                        onClick={() => setPayTarget(activeOrder)}
                        className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-emerald-700"
                      >
                        <CreditCard className="h-4 w-4" />
                        Pay ₹{activeOrder.total}
                      </button>
                    )}
                    {["PLACED", "ACCEPTED"].includes(activeOrder.status) && (
                      <button
                        type="button"
                        onClick={() => setCancelTarget(activeOrder.id)}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-white px-4 py-2.5 text-sm font-semibold text-rose-600 hover:bg-rose-50"
                      >
                        <XCircle className="h-4 w-4" />
                        Cancel Order
                      </button>
                    )}
                  </div>
                </div>

                {/* Progress Stepper */}
                {activeOrder.status !== "CANCELLED" && (
                  <div className="mt-6 grid grid-cols-5 gap-2">
                    {STEPS.map((step, i) => {
                      const done = i <= activeStepIdx;
                      return (
                        <div key={step} className="text-center">
                          <div
                            className={`mx-auto mb-1.5 flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold ${
                              done ? "bg-rose-600 text-white" : "bg-slate-200 text-slate-500"
                            }`}
                          >
                            {done ? <CheckCircle2 className="h-4 w-4" /> : i + 1}
                          </div>
                          <p className={`text-[11px] font-semibold ${done ? "text-slate-900" : "text-slate-400"}`}>
                            {step.replace("_", " ")}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="grid gap-6 lg:grid-cols-3">
                <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm lg:col-span-2">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-bold text-slate-900">Live Delivery Map</h3>
                      {riderLocation?.lat && !["DELIVERED", "CANCELLED"].includes(activeOrder.status) && (
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700">
                          <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />
                          LIVE (5s)
                        </span>
                      )}
                      {routeInfo && (
                        <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-[11px] font-bold text-blue-700">
                          {routeInfo.distanceKm} km by road • ~{routeInfo.durationMin} min
                        </span>
                      )}
                    </div>
                    <span className="text-xs text-slate-500">
                      {lastLocUpdatedAt ? `Updated ${lastLocUpdatedAt} • ` : ""}
                      R: Restaurant • D: Rider • C: You
                    </span>
                  </div>
                  <LiveMap
                    fitKey={activeOrder.id}
                    height="360px"
                    showRoadRoute={!["DELIVERED", "CANCELLED"].includes(activeOrder.status)}
                    orderStatus={activeOrder.status}
                    onRouteInfo={setRouteInfo}
                    restaurant={
                      activeOrder.restaurant?.location
                        ? { ...activeOrder.restaurant.location, name: activeOrder.restaurant.name }
                        : null
                    }
                    customer={
                      activeOrder.deliveryLocation
                        ? { ...activeOrder.deliveryLocation, address: activeOrder.deliveryAddress }
                        : null
                    }
                    rider={
                      riderLocation?.lat
                        ? {
                            lat: riderLocation.lat,
                            lng: riderLocation.lng,
                            name: activeOrder.assignedRider?.name || "Assigned Rider"
                          }
                        : null
                    }
                  />
                </div>

                <div className="space-y-4">
                  <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                    <h3 className="font-bold text-slate-900">Assigned Rider</h3>
                    {activeOrder.assignedRider ? (
                      <div className="mt-3 space-y-1 text-sm text-slate-700">
                        <p className="font-bold text-slate-900">{activeOrder.assignedRider.name}</p>
                        <p className="text-xs text-slate-500">
                          {activeOrder.assignedRider.vehicleType} • {activeOrder.assignedRider.vehicleNumber}
                        </p>
                        <p className="text-xs text-slate-500">Phone: {activeOrder.assignedRider.phone}</p>
                        {riderLocation?.lat && riderLocation?.lng && (
                          <div className="mt-2 rounded-lg bg-blue-50 px-3 py-2 text-[11px] text-blue-700">
                            <p className="font-semibold">
                              GPS: {Number(riderLocation.lat).toFixed(5)}, {Number(riderLocation.lng).toFixed(5)}
                            </p>
                            {lastLocUpdatedAt && <p>Last update: {lastLocUpdatedAt}</p>}
                          </div>
                        )}
                      </div>
                    ) : (
                      <p className="mt-2 text-xs text-slate-500">
                        {activeOrder.status === "READY"
                          ? "Searching for the nearest available rider via Redis GEO..."
                          : "Rider will be assigned automatically once the restaurant marks your food READY."}
                      </p>
                    )}
                  </div>

                  <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                    <h3 className="mb-3 font-bold text-slate-900">Order Timeline</h3>
                    <div className="max-h-52 space-y-2.5 overflow-y-auto pr-1">
                      {(activeOrder.events || []).map((ev, idx) => (
                        <div key={ev._id || idx} className="border-l-2 border-rose-500 pl-3 text-xs">
                          <p className="font-semibold text-slate-800">{ev.message}</p>
                          <p className="text-[10px] text-slate-400">
                            {new Date(ev.createdAt).toLocaleTimeString()}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* ORDER HISTORY TAB */}
      {tab === "orders" && (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-3">Order</th>
                  <th className="px-4 py-3">Restaurant</th>
                  <th className="px-4 py-3">Items</th>
                  <th className="px-4 py-3">Total</th>
                  <th className="px-4 py-3">Payment</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {orders.map((o) => (
                  <tr key={o.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-semibold text-slate-900">{o.orderCode}</td>
                    <td className="px-4 py-3 text-slate-600">{o.restaurant?.name}</td>
                    <td className="px-4 py-3 text-xs text-slate-500">
                      {o.items.map((i) => `${i.quantity}x ${i.name}`).join(", ")}
                    </td>
                    <td className="px-4 py-3 font-bold">₹{o.total}</td>
                    <td className="px-4 py-3">
                      <StatusBadge value={o.paymentStatus} />
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge value={o.status} />
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex items-center justify-end gap-3">
                        {o.paymentStatus !== "SUCCEEDED" && o.status !== "CANCELLED" && (
                          <button
                            type="button"
                            onClick={() => setPayTarget(o)}
                            className="text-xs font-bold text-emerald-600 hover:underline"
                          >
                            Pay
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setRiderLocation(null);
                            setLastLocUpdatedAt(null);
                            setRouteInfo(null);
                            setActiveOrder(o);
                            fetchOrderDetail(o.id);
                            setTab("track");
                          }}
                          className="text-xs font-bold text-rose-600 hover:underline"
                        >
                          Track
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {orders.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                      No orders placed yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* AI SUPPORT TAB */}
      {tab === "support" && (
        <div className="mx-auto max-w-3xl rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-100 p-4">
            <h2 className="font-bold text-slate-900">DispatchX AI Customer Support</h2>
            <p className="text-xs text-slate-500">
              {activeOrder
                ? `Checking order ${activeOrder.orderCode} using live DB & Redis GEO tools.`
                : "Ask about your latest Tomato order."}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {[
                "Where is my order?",
                "Why is my order late?",
                "Where is my delivery rider?",
                "When will my order arrive?"
              ].map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => sendSupportQuestion(prompt)}
                  className="rounded-full border border-rose-200 bg-rose-50 px-3 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>

          <div className="h-96 space-y-3 overflow-y-auto p-4">
            {chatMessages.map((msg, i) => (
              <div
                key={i}
                className={`flex ${msg.role === "user" ? "justify-end" : "justify-start"}`}
              >
                <div
                  className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm ${
                    msg.role === "user"
                      ? "bg-rose-600 text-white"
                      : "bg-slate-100 text-slate-800"
                  }`}
                >
                  <p className="whitespace-pre-wrap">{msg.text}</p>
                  {msg.meta && <p className="mt-1.5 text-[10px] text-slate-500">{msg.meta}</p>}
                </div>
              </div>
            ))}
            {chatLoading && (
              <p className="text-xs text-slate-400">Querying live order &amp; rider tools...</p>
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendSupportQuestion();
            }}
            className="flex gap-2 border-t border-slate-100 p-4"
          >
            <input
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder="Ask about your order..."
              className="flex-1 rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:border-rose-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={chatLoading}
              className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-sm font-bold text-white hover:bg-rose-700 disabled:opacity-60"
            >
              <Send className="h-4 w-4" />
              Ask
            </button>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(cancelTarget)}
        title="Cancel Tomato Order?"
        message="Are you sure you want to cancel this order? This action cannot be undone."
        confirmLabel="Yes, Cancel Order"
        onConfirm={cancelOrder}
        onCancel={() => setCancelTarget(null)}
      />

      <PaymentModal
        open={Boolean(payTarget)}
        order={payTarget}
        onClose={() => setPayTarget(null)}
        onSuccess={handlePaymentSuccess}
      />
    </Layout>
  );
}
