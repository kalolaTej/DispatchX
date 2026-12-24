import { useEffect, useRef } from "react";
import L from "leaflet";
import { getRoadRoute } from "../utils/roadRoute.js";

const createPin = (bg, label) =>
  L.divIcon({
    className: "",
    html: `<div style="background:${bg};color:#fff;width:30px;height:30px;border-radius:9999px;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:12px;border:2.5px solid #fff;box-shadow:0 3px 10px rgba(15,23,42,0.3);">${label}</div>`,
    iconSize: [30, 30],
    iconAnchor: [15, 15]
  });

const coordKey = (p) =>
  Number.isFinite(Number(p?.lat)) && Number.isFinite(Number(p?.lng))
    ? `${Number(p.lat).toFixed(4)},${Number(p.lng).toFixed(4)}`
    : "";

export default function LiveMap({
  restaurant,
  customer,
  rider,
  riders = [],
  fitKey = "default",
  showRoadRoute = false,
  orderStatus = "",
  onRouteInfo = null,
  onMapClick = null,
  height = "320px",
  center = [23.0225, 72.5714]
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const markerLayerRef = useRef(null);
  const routeLayerRef = useRef(null);
  const lastFitKeyRef = useRef(null);
  const lastRouteKeyRef = useRef("");
  const onMapClickRef = useRef(onMapClick);
  const onRouteInfoRef = useRef(onRouteInfo);
  onMapClickRef.current = onMapClick;
  onRouteInfoRef.current = onRouteInfo;

  // Create Leaflet map once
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

    routeLayerRef.current = L.layerGroup().addTo(mapRef.current);
    markerLayerRef.current = L.layerGroup().addTo(mapRef.current);

    // Optional click handler so users / restaurants can tap the map to set their exact pin
    mapRef.current.on("click", (e) => {
      if (onMapClickRef.current) {
        onMapClickRef.current({
          lat: Number(e.latlng.lat.toFixed(6)),
          lng: Number(e.latlng.lng.toFixed(6))
        });
      }
    });

    return () => {
      mapRef.current?.remove();
      mapRef.current = null;
      markerLayerRef.current = null;
      routeLayerRef.current = null;
      lastFitKeyRef.current = null;
      lastRouteKeyRef.current = "";
    };
  }, []);

  // Draw markers (R = Restaurant, C = Customer, D = Rider)
  useEffect(() => {
    if (!mapRef.current || !markerLayerRef.current) return;
    const group = markerLayerRef.current;
    group.clearLayers();

    const bounds = [];

    if (restaurant?.lat !== undefined && restaurant?.lng !== undefined && restaurant.lat !== null && restaurant.lng !== null) {
      const pt = [Number(restaurant.lat), Number(restaurant.lng)];
      if (Number.isFinite(pt[0]) && Number.isFinite(pt[1])) {
        L.marker(pt, { icon: createPin("#f97316", "R") })
          .bindPopup(`<b>Restaurant:</b> ${restaurant.name || "Pickup"}`)
          .addTo(group);
        bounds.push(pt);
      }
    }

    if (customer?.lat !== undefined && customer?.lng !== undefined && customer.lat !== null && customer.lng !== null) {
      const pt = [Number(customer.lat), Number(customer.lng)];
      if (Number.isFinite(pt[0]) && Number.isFinite(pt[1])) {
        L.marker(pt, { icon: createPin("#e11d48", "C") })
          .bindPopup(`<b>Delivery:</b> ${customer.address || "Customer"}`)
          .addTo(group);
        bounds.push(pt);
      }
    }

    if (rider?.lat !== undefined && rider?.lng !== undefined && rider.lat !== null && rider.lng !== null) {
      const pt = [Number(rider.lat), Number(rider.lng)];
      if (Number.isFinite(pt[0]) && Number.isFinite(pt[1])) {
        L.marker(pt, { icon: createPin("#2563eb", "D") })
          .bindPopup(`<b>Rider:</b> ${rider.name || "Live Rider"}`)
          .addTo(group);
        bounds.push(pt);
      }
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
        mapRef.current.fitBounds(bounds, { padding: [45, 45], maxZoom: 15 });
      }
    }
  }, [restaurant, customer, rider, riders, fitKey]);

  // Draw real drivable road route + directions using OSRM
  useEffect(() => {
    if (!mapRef.current || !routeLayerRef.current) return;

    if (!showRoadRoute) {
      routeLayerRef.current.clearLayers();
      lastRouteKeyRef.current = "";
      return;
    }

    const riderKey = coordKey(rider);
    const restKey = coordKey(restaurant);
    const custKey = coordKey(customer);

    const routeKey = `${orderStatus}|${riderKey}|${restKey}|${custKey}`;
    if (routeKey === lastRouteKeyRef.current) return;

    let cancelled = false;

    const drawRoads = async () => {
      const layer = routeLayerRef.current;
      if (!layer) return;

      // Case 1: Order is READY and rider is assigned -> active road is Rider -> Restaurant (pickup)
      // Also show the upcoming Restaurant -> Customer road as a dashed red line.
      if (orderStatus === "READY" && riderKey && restKey) {
        const [pickupRoad, dropRoad] = await Promise.all([
          getRoadRoute(rider, restaurant),
          custKey ? getRoadRoute(restaurant, customer) : Promise.resolve(null)
        ]);
        if (cancelled || !routeLayerRef.current) return;

        layer.clearLayers();
        if (pickupRoad?.points) {
          L.polyline(pickupRoad.points, { color: "#2563eb", weight: 5, opacity: 0.9 }).addTo(layer);
        }
        if (dropRoad?.points) {
          L.polyline(dropRoad.points, {
            color: "#e11d48",
            weight: 4,
            dashArray: "8 8",
            opacity: 0.65
          }).addTo(layer);
        }

        // Only cache the key AFTER a successful fetch (prevents React StrictMode from killing routes)
        if (pickupRoad || dropRoad) {
          lastRouteKeyRef.current = routeKey;
        }
        if (onRouteInfoRef.current) {
          onRouteInfoRef.current(
            pickupRoad
              ? {
                  distanceKm: pickupRoad.distanceKm,
                  durationMin: pickupRoad.durationMin,
                  leg: "To Restaurant (Pickup)",
                  steps: pickupRoad.steps || []
                }
              : null
          );
        }
        return;
      }

      // Case 2: Order is PICKED_UP and rider is assigned -> active road is Rider -> Customer
      if (riderKey && custKey) {
        const road = await getRoadRoute(rider, customer);
        if (cancelled || !routeLayerRef.current) return;

        layer.clearLayers();
        if (road?.points) {
          L.polyline(road.points, { color: "#2563eb", weight: 5, opacity: 0.9 }).addTo(layer);
          lastRouteKeyRef.current = routeKey;
          if (onRouteInfoRef.current) {
            onRouteInfoRef.current({
              distanceKm: road.distanceKm,
              durationMin: road.durationMin,
              leg: "To Customer (Delivery)",
              steps: road.steps || []
            });
          }
        } else if (onRouteInfoRef.current) {
          onRouteInfoRef.current(null);
        }
        return;
      }

      // Case 3: Before a rider is assigned -> show Restaurant -> Customer road
      if (restKey && custKey) {
        const road = await getRoadRoute(restaurant, customer);
        if (cancelled || !routeLayerRef.current) return;

        layer.clearLayers();
        if (road?.points) {
          L.polyline(road.points, {
            color: "#e11d48",
            weight: 4,
            dashArray: "8 8",
            opacity: 0.75
          }).addTo(layer);
          lastRouteKeyRef.current = routeKey;
          if (onRouteInfoRef.current) {
            onRouteInfoRef.current({
              distanceKm: road.distanceKm,
              durationMin: road.durationMin,
              leg: "Restaurant → Customer",
              steps: road.steps || []
            });
          }
        }
      }
    };

    drawRoads();

    return () => {
      cancelled = true;
    };
  }, [
    showRoadRoute,
    orderStatus,
    rider?.lat,
    rider?.lng,
    restaurant?.lat,
    restaurant?.lng,
    customer?.lat,
    customer?.lng
  ]);

  return (
    <div
      ref={containerRef}
      style={{ height }}
      className={`w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-100 ${
        onMapClick ? "cursor-crosshair" : ""
      }`}
    />
  );
}
