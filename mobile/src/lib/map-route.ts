export interface LatLng {
  lat: number;
  lng: number;
}

export function interpolateRoute(a: LatLng, b: LatLng, steps: number): LatLng[] {
  if (steps <= 0) return [];
  const out: LatLng[] = [];
  for (let i = 1; i <= steps; i++) {
    const t = i / (steps + 1);
    out.push({ lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t });
  }
  return out;
}

/** Join two direction legs without duplicating the shared endpoint. */
export function mergeRouteLegs(first: LatLng[], second: LatLng[]): LatLng[] {
  if (!first.length) return second;
  if (!second.length) return first;
  return [...first, ...second.slice(1)];
}

/** Great-circle distance in metres. */
export function distanceMeters(a: LatLng, b: LatLng): number {
  const R = 6371000;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const s1 = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s1));
}
