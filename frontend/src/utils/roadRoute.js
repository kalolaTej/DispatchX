// Simple helper: format an OSRM step into a plain readable direction string
const formatStepText = (step) => {
  const type = step?.maneuver?.type || "continue";
  const modifier = step?.maneuver?.modifier || "";
  const roadName = step?.name ? ` onto ${step.name}` : "";
  const distM = Math.round(step?.distance || 0);
  const distLabel = distM >= 1000 ? `${(distM / 1000).toFixed(1)} km` : `${distM} m`;

  if (type === "depart") {
    return { text: `Start${modifier ? ` heading ${modifier}` : ""}${roadName}`, distance: distLabel };
  }
  if (type === "arrive") {
    return { text: "Arrive at destination", distance: "0 m" };
  }
  if (type === "turn") {
    return { text: `Turn ${modifier || "ahead"}${roadName}`, distance: distLabel };
  }
  if (type === "roundabout" || type === "rotary") {
    const exit = step?.maneuver?.exit ? ` (exit ${step.maneuver.exit})` : "";
    return { text: `Take roundabout${exit}${roadName}`, distance: distLabel };
  }
  if (type === "merge") {
    return { text: `Merge ${modifier || ""}${roadName}`.trim(), distance: distLabel };
  }
  return { text: `Continue ${modifier || "straight"}${roadName}`.trim(), distance: distLabel };
};

// Fetch a real drivable road route + turn-by-turn directions from OSRM (OpenStreetMap roads).
// No API key required. OSRM expects "lng,lat" and returns GeoJSON [lng, lat] points.
export const getRoadRoute = async (from, to) => {
  const lat1 = Number(from?.lat);
  const lng1 = Number(from?.lng);
  const lat2 = Number(to?.lat);
  const lng2 = Number(to?.lng);

  if (![lat1, lng1, lat2, lng2].every((n) => Number.isFinite(n))) {
    return null;
  }

  try {
    const url =
      `https://router.project-osrm.org/route/v1/driving/` +
      `${lng1},${lat1};${lng2},${lat2}?overview=full&geometries=geojson&steps=true`;

    const res = await fetch(url);
    if (!res.ok) return null;

    const data = await res.json();
    const route = data?.routes?.[0];
    if (!route?.geometry?.coordinates?.length) return null;

    // Flip [lng, lat] from GeoJSON into [lat, lng] for Leaflet
    const points = route.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
    const distanceKm = Number((route.distance / 1000).toFixed(2));
    const durationMin = Math.max(1, Math.ceil(route.duration / 60));

    const rawSteps = route.legs?.[0]?.steps || [];
    const steps = rawSteps.map(formatStepText);

    return { points, distanceKm, durationMin, steps };
  } catch {
    return null;
  }
};
