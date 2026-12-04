import { GoogleMap, Marker, Polyline } from '@react-google-maps/api';
import { useEffect, useMemo, useRef, useState } from 'react';
import { config } from '@/config';
import { useGoogleMaps } from '@/hooks/useGoogleMaps';
import type { MapMarker } from './MapView';

const COLORS: Record<string, string> = {
  pickup: '#5B3DF5',
  dropoff: '#19C6A5',
  rider: '#5B3DF5',
  pin: '#EF4444',
};

const MAP_OPTIONS: google.maps.MapOptions = {
  disableDefaultUI: false,
  zoomControl: true,
  streetViewControl: false,
  mapTypeControl: false,
  fullscreenControl: true,
};

export function GoogleMapView({
  markers,
  center,
  zoom,
  height = 420,
  onPick,
  route,
  fitPoints,
  fitKey,
  onFailed,
}: {
  markers: MapMarker[];
  center?: [number, number];
  zoom?: number;
  height?: number;
  onPick?: (lat: number, lng: number) => void;
  route?: [number, number][];
  fitPoints?: [number, number][];
  fitKey?: string | null;
  onFailed?: () => void;
}) {
  const mapRef = useRef<google.maps.Map | null>(null);
  const { isLoaded, loadError } = useGoogleMaps();

  // Initial centre only. Passing a fresh `center` on every render makes the
  // map snap back each time the page polls, so it is read once.
  const [initialCenter] = useState(() => ({ lat: center?.[0] ?? config.mapCenter[0], lng: center?.[1] ?? config.mapCenter[1] }));
  const [initialZoom] = useState(() => zoom ?? config.mapZoom);

  const polylinePath = useMemo(
    () => (route ?? []).map(([lat, lng]) => ({ lat, lng })),
    [route],
  );

  const fitMap = (map: google.maps.Map) => {
    if (fitPoints && fitPoints.length > 1) {
      const bounds = new google.maps.LatLngBounds();
      fitPoints.forEach(([lat, lng]) => bounds.extend({ lat, lng }));
      map.fitBounds(bounds, 48);
      return;
    }
    // Single point (e.g. pickup known but no drop-off coords): centering alone
    // leaves the map at the wide regional default zoom, so the lone pin is a
    // speck. Pan to it AND zoom in to a street-level view.
    const single = fitPoints?.[0] ?? center;
    if (single) {
      map.panTo({ lat: single[0], lng: single[1] });
      map.setZoom(15);
    }
  };

  // Re-fit only when the caller says the view changed (fitKey), not on every
  // poll that hands us new arrays with the same points.
  const fitRef = useRef(fitMap);
  fitRef.current = fitMap;
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    fitRef.current(map);
  }, [fitKey]);

  useEffect(() => {
    if (loadError) onFailed?.();
  }, [loadError, onFailed]);

  if (loadError) {
    return (
      <div className="dm-map dm-map-fallback" style={{ height }}>
        <p>Google Maps failed to load.</p><p className="dm-map-error-detail">{loadError.message}</p><p className="dm-map-error-detail">Enable the Maps JavaScript API for this key and allow this site in the key's HTTP referrers.</p>
      </div>
    );
  }

  if (!isLoaded) {
    return <div className="dm-map dm-map-loading" style={{ height }}>Loading map…</div>;
  }

  const markerIcon = (kind: string, stale?: boolean, selected?: boolean) => {
    const color = stale ? '#9CA3AF' : COLORS[kind] ?? '#5B3DF5';
    const size = selected ? 22 : 18;
    return {
      path: google.maps.SymbolPath.CIRCLE,
      fillColor: color,
      fillOpacity: 1,
      strokeColor: '#ffffff',
      strokeWeight: selected ? 4 : 3,
      scale: size / 2,
    };
  };

  return (
    <GoogleMap
      mapContainerClassName="dm-map"
      mapContainerStyle={{ height, width: '100%' }}
      center={initialCenter}
      zoom={initialZoom}
      onLoad={(map) => {
        mapRef.current = map;
        fitMap(map);
      }}
      onClick={(e) => {
        if (!onPick || !e.latLng) return;
        onPick(e.latLng.lat(), e.latLng.lng());
      }}
      options={MAP_OPTIONS}
    >
      {polylinePath.length > 1 && (
        <Polyline
          path={polylinePath}
          options={{ strokeColor: '#5B3DF5', strokeOpacity: 0.85, strokeWeight: 4 }}
        />
      )}
      {markers.map((m, i) => (
        <Marker
          key={m.id ?? `${m.lat}-${m.lng}-${i}`}
          position={{ lat: m.lat, lng: m.lng }}
          title={m.label}
          icon={markerIcon(m.kind ?? 'pin', m.stale, m.selected)}
        />
      ))}
    </GoogleMap>
  );
}
