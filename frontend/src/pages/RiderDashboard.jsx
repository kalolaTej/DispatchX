import { useState, useEffect, useCallback, useRef } from "react";
import { Bell, Bike, Power, Navigation, CheckCircle, XCircle, MapPin } from "lucide-react";
import Layout from "../components/Layout.jsx";
import StatusBadge from "../components/StatusBadge.jsx";
import LiveMap from "../components/LiveMap.jsx";
import api, { getErrorMessage } from "../api/client.js";
import { getSocket } from "../utils/socket.js";
import { useAuth } from "../context/AuthContext.jsx";

export default function RiderDashboard() {
  const { rider, setRider } = useAuth();
  const [tab, setTab] = useState("offers");
  const [offers, setOffers] = useState([]);
  const [orders, setOrders] = useState([]);
  const [location, setLocation] = useState({
    lat: rider?.lastLocation?.lat || 23.0272,
    lng: rider?.lastLocation?.lng || 72.5612
  });
  const [autoPing, setAutoPing] = useState(true);
  const [useRealGps, setUseRealGps] = useState(true);
  const [gpsStatus, setGpsStatus] = useState("Waiting to start...");
  const [lastPingAt, setLastPingAt] = useState(null);
  const [routeInfoMap, setRouteInfoMap] = useState({});
  const [toast, setToast] = useState({ msg: "", type: "info" });
  const [, setTick] = useState(0);
  const locRef = useRef(location);
  locRef.current = location;

  const riderId = rider?._id || rider?.id;

  const showToast = (msg, type = "info") => {
    setToast({ msg, type });
    setTimeout(() => setToast({ msg: "", type: "info" }), 4000);
  };

  const fetchProfile = useCallback(async () => {
    try {
      const res = await api.get("/api/riders/me");
      const r = res.data?.data;
      setRider(r);
      if (r?.liveLocation?.lat) {
        setLocation({ lat: r.liveLocation.lat, lng: r.liveLocation.lng });
      }
    } catch (err) {
      showToast(getErrorMessage(err), "error");
    }
  }, [setRider]);

  const fetchOffers = useCallback(async () => {
    if (!riderId) return;
    try {
      const res = await api.get(`/api/riders/${riderId}/offers`);
      setOffers(res.data?.offers || []);
    } catch {
      // ignore
    }
  }, [riderId]);

  const fetchOrders = useCallback(async () => {
    if (!riderId) return;
    try {
      const res = await api.get(`/api/riders/${riderId}/orders`);
      setOrders(res.data?.data || []);
    } catch {
      // ignore
    }
  }, [riderId]);

  useEffect(() => {
    fetchProfile();
  }, [fetchProfile]);

  useEffect(() => {
    if (!riderId) return;
    fetchOffers();
    fetchOrders();
  }, [riderId, fetchOffers, fetchOrders]);

  // Countdown tick every 1 second for 30s offer timers
  useEffect(() => {
    const t = setInterval(() => setTick((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, []);

  // Socket.IO live offer notifications
  useEffect(() => {
    if (!riderId) return;
    const socket = getSocket();
    socket.emit("join:rider", riderId);

    const onNewOffer = () => {
      fetchOffers();
      showToast("New delivery offer received! Respond within 30 seconds.", "info");
    };
    const onOfferUpdated = () => {
      fetchOffers();
      fetchOrders();
      fetchProfile();
    };

    socket.on("offer:new", onNewOffer);
    socket.on("offer:updated", onOfferUpdated);
    socket.on("order:updated", onOfferUpdated);

    return () => {
      socket.off("offer:new", onNewOffer);
      socket.off("offer:updated", onOfferUpdated);
      socket.off("order:updated", onOfferUpdated);
    };
  }, [riderId, fetchOffers, fetchOrders, fetchProfile]);

  // Simple helper: read real phone/browser GPS when available
  const readCurrentGps = useCallback(() => {
    return new Promise((resolve) => {
      if (!navigator.geolocation) {
        setGpsStatus("GPS not supported in this browser — using last position");
        resolve(null);
        return;
      }

      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const coords = {
            lat: Number(pos.coords.latitude.toFixed(6)),
            lng: Number(pos.coords.longitude.toFixed(6))
          };
          setGpsStatus("Live device GPS active");
          resolve(coords);
        },
        () => {
          setGpsStatus("GPS permission blocked — using manual/last position");
          resolve(null);
        },
        { enableHighAccuracy: true, timeout: 4000, maximumAge: 0 }
      );
    });
  }, []);

  const sendLocationPing = useCallback(
    async (coords = null) => {
      if (!riderId) return;
      try {
        let nextCoords = coords;

        if (!nextCoords && useRealGps) {
          nextCoords = await readCurrentGps();
        }
        if (!nextCoords) {
          nextCoords = locRef.current;
        }

        setLocation(nextCoords);
        await api.post(`/api/riders/${riderId}/location`, {
          lat: Number(nextCoords.lat),
          lng: Number(nextCoords.lng)
        });
        setLastPingAt(new Date().toLocaleTimeString());
      } catch {
        // ignore transient ping failure
      }
    },
    [riderId, useRealGps, readCurrentGps]
  );

  // Automatic 5-second live GPS ping when online
  useEffect(() => {
    if (!riderId || !rider?.isOnline || !autoPing) return;
    sendLocationPing();
    const timer = setInterval(() => sendLocationPing(), 5000);
    return () => clearInterval(timer);
  }, [riderId, rider?.isOnline, autoPing, sendLocationPing]);

  const toggleOnline = async () => {
    if (!riderId) return;
    try {
      const nextState = !rider?.isOnline;
      let currentCoords = location;
      if (nextState && useRealGps) {
        const gpsCoords = await readCurrentGps();
        if (gpsCoords) {
          currentCoords = gpsCoords;
          setLocation(gpsCoords);
        }
      }
      await api.patch(`/api/riders/${riderId}/availability`, {
        isOnline: nextState,
        lat: currentCoords.lat,
        lng: currentCoords.lng
      });
      await fetchProfile();
      showToast(`You are now ${nextState ? "ONLINE" : "OFFLINE"}.`, "success");
    } catch (err) {
      showToast(getErrorMessage(err), "error");
    }
  };

  const simulateMove = async () => {
    const next = {
      lat: Number((location.lat + (Math.random() - 0.5) * 0.004).toFixed(6)),
      lng: Number((location.lng + (Math.random() - 0.5) * 0.004).toFixed(6))
    };
    setLocation(next);
    await sendLocationPing(next);
    showToast(`GPS moved to (${next.lat.toFixed(4)}, ${next.lng.toFixed(4)})`, "success");
  };

  const acceptOffer = async (offerId) => {
    try {
      await api.post(`/api/riders/${riderId}/offers/${offerId}/accept`);
      await Promise.all([fetchProfile(), fetchOffers(), fetchOrders()]);
      setTab("deliveries");
      showToast("Offer accepted! Head to the restaurant for pickup.", "success");
    } catch (err) {
      await fetchOffers();
      showToast(getErrorMessage(err), "error");
    }
  };

  const rejectOffer = async (offerId) => {
    try {
      await api.post(`/api/riders/${riderId}/offers/${offerId}/reject`);
      await fetchOffers();
      showToast("Offer rejected. Reassigning to next rider.", "info");
    } catch (err) {
      showToast(getErrorMessage(err), "error");
    }
  };

  const updateDeliveryStatus = async (orderId, status) => {
    try {
      await api.post(`/api/orders/${orderId}/status`, { status });
      await Promise.all([fetchProfile(), fetchOrders()]);
      showToast(
        status === "DELIVERED" ? "Delivery completed! Capacity freed." : "Order marked PICKED UP!",
        "success"
      );
    } catch (err) {
      showToast(getErrorMessage(err), "error");
    }
  };

  const activeDeliveries = orders.filter((o) => ["READY", "PICKED_UP"].includes(o.status));
  const pendingOffers = offers.filter((o) => new Date(o.expiresAt).getTime() > Date.now());

  const navItems = [
    { id: "offers", label: "Incoming Offers", icon: Bell, badge: pendingOffers.length },
    { id: "deliveries", label: "My Deliveries", icon: Bike, badge: activeDeliveries.length },
    { id: "location", label: "Live Location", icon: MapPin }
  ];

  return (
    <Layout
      title={`Rider Hub — ${rider?.name || "Delivery Partner"}`}
      subtitle={`Capacity: ${rider?.activeOrderCount || 0} / ${rider?.maxCapacity || 2} active • ${
        rider?.vehicleType || "BIKE"
      }`}
      navItems={navItems}
      activeTab={tab}
      onTabChange={setTab}
    >
      {/* Rider Status Bar */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex items-center gap-3">
          <StatusBadge value={rider?.isOnline ? "ONLINE" : "OFFLINE"} />
          <span className="text-sm font-semibold text-slate-700">
            Load:{" "}
            <strong className="text-slate-900">
              {rider?.activeOrderCount || 0}/{rider?.maxCapacity || 2}
            </strong>
          </span>
          <span className="text-xs text-slate-500">
            Completed: <strong>{rider?.totalDeliveries || 0}</strong>
          </span>
          {lastPingAt && (
            <span className="text-xs text-emerald-600">Last Redis GPS ping: {lastPingAt}</span>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={simulateMove}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100"
          >
            <Navigation className="h-3.5 w-3.5" />
            Step GPS Ping
          </button>
          <button
            type="button"
            onClick={toggleOnline}
            className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold text-white ${
              rider?.isOnline
                ? "bg-slate-700 hover:bg-slate-800"
                : "bg-emerald-600 hover:bg-emerald-700"
            }`}
          >
            <Power className="h-3.5 w-3.5" />
            Go {rider?.isOnline ? "Offline" : "Online"}
          </button>
        </div>
      </div>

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

      {/* OFFERS TAB */}
      {tab === "offers" && (
        <div className="grid gap-4 md:grid-cols-2">
          {pendingOffers.map((offer) => {
            const secondsLeft = Math.max(
              0,
              Math.ceil((new Date(offer.expiresAt).getTime() - Date.now()) / 1000)
            );
            return (
              <div
                key={offer.offer_id}
                className="rounded-2xl border-2 border-amber-300 bg-amber-50/40 p-5 shadow-sm"
              >
                <div className="flex items-start justify-between">
                  <div>
                    <p className="text-xs font-bold uppercase text-amber-700">
                      Delivery Offer • {offer.orderCode}
                    </p>
                    <h3 className="text-lg font-extrabold text-slate-900">
                      {offer.restaurantName || "Tomato Restaurant"}
                    </h3>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      {offer.isBatched && (
                        <span className="rounded bg-indigo-100 px-2 py-0.5 text-[10px] font-bold text-indigo-700">
                          BATCHED (2nd Stop)
                        </span>
                      )}
                      {offer.surgeMultiplier > 1 && (
                        <span className="rounded bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-700">
                          SURGE {offer.surgeMultiplier}x {offer.estimatedBonusPayout > 0 ? `(+₹${offer.estimatedBonusPayout})` : ""}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="rounded-xl bg-amber-500 px-3 py-1.5 text-center text-white">
                    <p className="text-lg font-extrabold leading-none">{secondsLeft}s</p>
                    <p className="text-[9px] font-semibold uppercase">Left</p>
                  </div>
                </div>
                <div className="mt-3 space-y-1 text-xs text-slate-700">
                  <p>
                    <strong>Pickup:</strong> {offer.restaurantAddress}
                  </p>
                  <p>
                    <strong>Drop:</strong> {offer.deliveryAddress}
                  </p>
                  <p>
                    <strong>Distance:</strong> {offer.distanceKm} km • <strong>Order Value:</strong> ₹
                    {offer.total}
                  </p>
                </div>
                <div className="mt-4 flex gap-3">
                  <button
                    type="button"
                    disabled={secondsLeft === 0}
                    onClick={() => acceptOffer(offer.offer_id)}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 py-2.5 text-sm font-bold text-white hover:bg-emerald-700 disabled:bg-slate-300"
                  >
                    <CheckCircle className="h-4 w-4" /> Accept
                  </button>
                  <button
                    type="button"
                    onClick={() => rejectOffer(offer.offer_id)}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-rose-300 bg-white py-2.5 text-sm font-bold text-rose-600 hover:bg-rose-50"
                  >
                    <XCircle className="h-4 w-4" /> Reject
                  </button>
                </div>
              </div>
            );
          })}
          {pendingOffers.length === 0 && (
            <div className="col-span-full rounded-2xl border border-dashed border-slate-300 bg-white p-12 text-center text-sm text-slate-500">
              {rider?.isOnline
                ? "Waiting for nearby READY orders from Tomato restaurants..."
                : "Go ONLINE to receive delivery offers."}
            </div>
          )}
        </div>
      )}

      {/* ACTIVE DELIVERIES TAB */}
      {tab === "deliveries" && (
        <div className="grid gap-4 lg:grid-cols-2">
          {orders.map((o) => {
            const isActiveDelivery = ["READY", "PICKED_UP"].includes(o.status);
            const routeInfo = routeInfoMap[o.id];
            const gmapsDest =
              o.status === "READY" && o.restaurant?.location?.lat
                ? `${o.restaurant.location.lat},${o.restaurant.location.lng}`
                : `${o.deliveryLocation?.lat},${o.deliveryLocation?.lng}`;
            const gmapsUrl = `https://www.google.com/maps/dir/?api=1&origin=${location.lat},${location.lng}&destination=${gmapsDest}&travelmode=driving`;

            return (
              <div key={o.id} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="flex items-start justify-between">
                  <div>
                    <p className="text-xs font-semibold text-slate-500">
                      {o.orderCode}
                      {o.batchId ? ` • ${o.batchId} (Stop #${o.batchSequence || 1})` : ""}
                    </p>
                    <h3 className="font-bold text-slate-900">{o.restaurant?.name}</h3>
                  </div>
                  <StatusBadge value={o.status} />
                </div>
                <div className="mt-3 space-y-1 text-xs text-slate-600">
                  <p>
                    <strong>Pickup:</strong> {o.restaurant?.address}
                  </p>
                  <p>
                    <strong>Deliver to:</strong> {o.customer?.fullName} — {o.deliveryAddress}
                  </p>
                  <p>
                    <strong>Order Total:</strong> ₹{o.total} • <strong>ETA:</strong>{" "}
                    {o.etaMinutes !== null ? `${o.etaMinutes} min` : "—"}
                  </p>
                </div>

                {/* Live valid road route & turn-by-turn directions */}
                {isActiveDelivery && (o.restaurant?.location?.lat || o.deliveryLocation?.lat) && (
                  <div className="mt-4 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span
                        className={`rounded-full px-3 py-1 text-xs font-bold ${
                          o.status === "READY"
                            ? "bg-orange-100 text-orange-800"
                            : "bg-blue-100 text-blue-800"
                        }`}
                      >
                        {o.status === "READY"
                          ? "Step 1: Go to Restaurant (Pickup)"
                          : "Step 2: Go to Customer (Drop-off)"}
                      </span>
                      <a
                        href={gmapsUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs font-semibold text-rose-600 hover:underline"
                      >
                        Open in Google Maps ↗
                      </a>
                    </div>

                    <p className="text-xs font-semibold text-blue-700">
                      {routeInfo
                        ? `${routeInfo.leg}: ${routeInfo.distanceKm} km by road • ~${routeInfo.durationMin} min`
                        : "Fetching valid road route..."}
                    </p>

                    <LiveMap
                      fitKey={`rider-order-${o.id}-${o.status}`}
                      height="260px"
                      showRoadRoute
                      orderStatus={o.status}
                      onRouteInfo={(info) =>
                        setRouteInfoMap((prev) => ({ ...prev, [o.id]: info }))
                      }
                      rider={{ lat: location.lat, lng: location.lng, name: rider?.name || "You" }}
                      restaurant={
                        o.restaurant?.location
                          ? { ...o.restaurant.location, name: o.restaurant.name }
                          : null
                      }
                      customer={
                        o.deliveryLocation
                          ? {
                              lat: o.deliveryLocation.lat,
                              lng: o.deliveryLocation.lng,
                              address: o.deliveryAddress
                            }
                          : null
                      }
                    />

                    {/* Simple step-by-step road directions */}
                    {routeInfo?.steps?.length > 0 && (
                      <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                        <p className="mb-2 text-xs font-bold text-slate-800">
                          Directions — {routeInfo.leg}
                        </p>
                        <ol className="max-h-40 space-y-1.5 overflow-y-auto pr-1 text-xs text-slate-700">
                          {routeInfo.steps.map((step, idx) => (
                            <li key={idx} className="flex items-start justify-between gap-2">
                              <span>
                                <strong className="text-blue-700">{idx + 1}.</strong> {step.text}
                              </span>
                              <span className="shrink-0 font-semibold text-slate-500">
                                {step.distance}
                              </span>
                            </li>
                          ))}
                        </ol>
                      </div>
                    )}
                  </div>
                )}

                <div className="mt-4 flex gap-2">
                  {o.status === "READY" && (
                    <button
                      type="button"
                      onClick={() => updateDeliveryStatus(o.id, "PICKED_UP")}
                      className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-700"
                    >
                      Mark PICKED UP
                    </button>
                  )}
                  {o.status === "PICKED_UP" && (
                    <button
                      type="button"
                      onClick={() => updateDeliveryStatus(o.id, "DELIVERED")}
                      className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700"
                    >
                      Mark DELIVERED
                    </button>
                  )}
                </div>
              </div>
            );
          })}
          {orders.length === 0 && (
            <div className="col-span-full rounded-2xl border border-dashed border-slate-300 bg-white p-12 text-center text-sm text-slate-500">
              No assigned deliveries yet.
            </div>
          )}
        </div>
      )}

      {/* LIVE LOCATION TAB */}
      {tab === "location" && (
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-bold text-slate-900">Your Live GPS Feed (Redis GEO)</h3>
              <p className="text-xs text-slate-500">
                Lat: {location.lat.toFixed(5)}, Lng: {location.lng.toFixed(5)} • Sent every 5s when online
              </p>
              <p className="mt-1 text-xs font-medium text-blue-600">{gpsStatus}</p>
            </div>
            <div className="flex flex-wrap items-center gap-4">
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                <input
                  type="checkbox"
                  checked={useRealGps}
                  onChange={(e) => setUseRealGps(e.target.checked)}
                  className="rounded text-rose-600"
                />
                Use real device GPS
              </label>
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                <input
                  type="checkbox"
                  checked={autoPing}
                  onChange={(e) => setAutoPing(e.target.checked)}
                  className="rounded text-rose-600"
                />
                Auto-send every 5s
              </label>
            </div>
          </div>
          <LiveMap
            fitKey={riderId || "rider-self"}
            height="380px"
            rider={{ lat: location.lat, lng: location.lng, name: rider?.name || "You" }}
          />
        </div>
      )}
    </Layout>
  );
}
