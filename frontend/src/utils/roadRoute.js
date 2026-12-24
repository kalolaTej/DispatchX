// Fetch a real drivable road route from the free public OSRM API (OpenStreetMap roads).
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
      `${lng1},${lat1};${lng2},${lat2}?overview=full&geometries=geojson`;

    const res = await fetch(url);
    if (!res.ok) return null;

    const data = await res.json();
    const route = data?.routes?.[0];
    if (!route?.geometry?.coordinates?.length) return null;

    // Flip [lng, lat] from GeoJSON into [lat, lng] for Leaflet
    const points = route.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
    const distanceKm = Number((route.distance / 1000).toFixed(2));
    const durationMin = Math.max(1, Math.ceil(route.duration / 60));

    return { points, distanceKm, durationMin };
  } catch {
    return null;
  }
};
