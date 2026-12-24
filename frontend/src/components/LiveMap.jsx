import { useEffect, useRef } from "react";
import L from "leaflet";

const createPin = (bg, label) =>
  L.divIcon({
    className: "",
    html: `<div style="background:${bg};color:#fff;width:30px;height:30px;border-radius:9999px;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:12px;border:2.5px solid #fff;box-shadow:0 3px 10px rgba(15,23,42,0.3);">${label}</div>`,
    iconSize: [30, 30],
    iconAnchor: [15, 15]
  });

export default function LiveMap({
  restaurant,
  customer,
  rider,
  riders = [],
  fitKey = "default",
  height = "320px",
  center = [23.0225, 72.5714]
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const layerGroupRef = useRef(null);
  const lastFitKeyRef = useRef(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    mapRef.current = L.map(containerRef.current, {
      center,
      zoom: 13,
      scrollWheelZoom: false
    });

    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap contributors"
    }).addTo(mapRef.current);

    layerGroupRef.current = L.layerGroup().addTo(mapRef.current);

    return () => {
      mapRef.current?.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!mapRef.current || !layerGroupRef.current) return;
    const group = layerGroupRef.current;
    group.clearLayers();

    const bounds = [];

    if (restaurant?.lat && restaurant?.lng) {
      const pt = [Number(restaurant.lat), Number(restaurant.lng)];
      L.marker(pt, { icon: createPin("#f97316", "R") })
        .bindPopup(`<b>Restaurant:</b> ${restaurant.name || "Pickup"}`)
        .addTo(group);
      bounds.push(pt);
    }

    if (customer?.lat && customer?.lng) {
      const pt = [Number(customer.lat), Number(customer.lng)];
      L.marker(pt, { icon: createPin("#e11d48", "C") })
        .bindPopup(`<b>Delivery:</b> ${customer.address || "Customer"}`)
        .addTo(group);
      bounds.push(pt);
    }

    if (rider?.lat && rider?.lng) {
      const pt = [Number(rider.lat), Number(rider.lng)];
      L.marker(pt, { icon: createPin("#2563eb", "D") })
        .bindPopup(`<b>Rider:</b> ${rider.name || "Live Rider"}`)
        .addTo(group);
      bounds.push(pt);

      // Show a simple line from the rider to the customer drop location
      if (customer?.lat && customer?.lng) {
        L.polyline([pt, [Number(customer.lat), Number(customer.lng)]], {
          color: "#2563eb",
          weight: 3,
          dashArray: "4 6",
          opacity: 0.75
        }).addTo(group);
      }
    }

    if (restaurant?.lat && customer?.lat) {
      L.polyline(
        [
          [Number(restaurant.lat), Number(restaurant.lng)],
          [Number(customer.lat), Number(customer.lng)]
        ],
        { color: "#e11d48", weight: 2.5, dashArray: "6 8", opacity: 0.45 }
      ).addTo(group);
    }

    for (const r of riders) {
      if (r.location?.lat && r.location?.lng) {
        const pt = [Number(r.location.lat), Number(r.location.lng)];
        L.marker(pt, { icon: createPin(r.isOnline ? "#10b981" : "#64748b", "🛵") })
          .bindPopup(
            `<b>${r.name}</b><br/>Status: ${r.isOnline ? "Online" : "Offline"}<br/>Load: ${r.activeOrderCount}/${r.maxCapacity}`
          )
          .addTo(group);
        bounds.push(pt);
      }
    }

    // Only auto-zoom once per order so the map doesn't jump every 5 seconds
    const hasChangedOrder = lastFitKeyRef.current !== fitKey;
    if (bounds.length > 0 && hasChangedOrder) {
      lastFitKeyRef.current = fitKey;
      if (bounds.length === 1) {
        mapRef.current.setView(bounds[0], 14);
      } else {
        mapRef.current.fitBounds(bounds, { padding: [40, 40], maxZoom: 15 });
      }
    }
  }, [restaurant, customer, rider, riders, fitKey]);

  return (
    <div
      ref={containerRef}
      style={{ height }}
      className="w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-100"
    />
  );
}
