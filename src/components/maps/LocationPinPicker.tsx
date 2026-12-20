import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { AlertCircle, CheckCircle2, Crosshair, Loader2, MapPin, RotateCcw } from 'lucide-react';
import type { LocationSource } from '../../types/commerce';
import {
  DEFAULT_STORE_COORDS,
  calculateDistanceKm,
  formatDistanceLabel,
  reverseGeocodeNominatim,
  sanitizeCoords,
  type LatLng,
  type ReverseGeocodeResult,
} from '../../utils/location';

export interface LocationPinPickerProps {
  /** Current pinned coordinates (null/undefined before customer drops a pin). */
  value: LatLng | null;
  /** Called whenever user clicks the map, drags the pin, or taps Use My Current Location. */
  onChange: (coords: LatLng, source: LocationSource) => void;
  /** Optional reverse-geocoded address callback (called politely after drag/click/GPS). */
  onAddressDetected?: (detected: ReverseGeocodeResult) => void;
  /** Store pin used to measure distance and optionally display the shop marker + radius ring. */
  storeCoords?: LatLng;
  /** Delivery radius in km (shown as a light green circle when showStoreReference is true). */
  deliveryRadiusKm?: number;
  /** Show shop pin + radius circle + distance readout (true for customer, false when picking the shop itself). */
  showStoreReference?: boolean;
  /** Visual height class for the map container. */
  heightClassName?: string;
  /** Friendly heading text above the map. */
  title?: string;
  /** Short helper sentence below the heading. */
  subtitle?: string;
  /** Label shown on the GPS button. */
  gpsButtonLabel?: string;
  /** Accessible label for the interactive map region. */
  ariaLabel?: string;
}

const PIN_MARKER_HTML = `
  <div style="
    width: 34px;
    height: 34px;
    display: flex;
    align-items: center;
    justify-content: center;
    transform: translateY(-4px);
    filter: drop-shadow(0 4px 8px rgba(12,131,31,0.38));
  ">
    <svg width="32" height="32" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 2C7.86 2 4.5 5.36 4.5 9.5C4.5 14.88 12 22 12 22C12 22 19.5 14.88 19.5 9.5C19.5 5.36 16.14 2 12 2Z" fill="#0C831F" stroke="#FFFFFF" stroke-width="1.8"/>
      <circle cx="12" cy="9.5" r="3.2" fill="#FFFFFF"/>
    </svg>
  </div>
`;

const STORE_MARKER_HTML = `
  <div style="
    width: 28px;
    height: 28px;
    border-radius: 9999px;
    background: #111827;
    border: 2.5px solid #F8CB46;
    color: #FFFFFF;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 13px;
    font-weight: 800;
    box-shadow: 0 3px 8px rgba(0,0,0,0.28);
  " title="Dhanlaxmi Kirana Store">S</div>
`;

export const LocationPinPicker: React.FC<LocationPinPickerProps> = ({
  value,
  onChange,
  onAddressDetected,
  storeCoords = DEFAULT_STORE_COORDS,
  deliveryRadiusKm = 5,
  showStoreReference = true,
  heightClassName = 'h-56 sm:h-64',
  title = 'Pin Your Exact Gate on Map',
  subtitle = 'Tap "Use My Location" or slide the green pin straight onto your gate.',
  gpsButtonLabel = 'Use My Location',
  ariaLabel = 'Interactive delivery location map',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const storeLayerRef = useRef<L.LayerGroup | null>(null);
  const reverseAbortRef = useRef<AbortController | null>(null);
  const onChangeRef = useRef(onChange);
  const onAddressDetectedRef = useRef(onAddressDetected);

  onChangeRef.current = onChange;
  onAddressDetectedRef.current = onAddressDetected;

  const [locatingGps, setLocatingGps] = useState(false);
  const [lookingUpAddress, setLookingUpAddress] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [gpsAccuracyMeters, setGpsAccuracyMeters] = useState<number | null>(null);

  const safeValue = useMemo(
    () => (value ? sanitizeCoords(value.lat, value.lng) : null),
    [value]
  );
  const safeStore = useMemo(
    () => sanitizeCoords(storeCoords.lat, storeCoords.lng) || DEFAULT_STORE_COORDS,
    [storeCoords.lat, storeCoords.lng]
  );

  const distanceInfo = useMemo(() => {
    if (!showStoreReference || !safeValue) return null;
    return calculateDistanceKm(safeStore, safeValue);
  }, [showStoreReference, safeStore, safeValue]);

  const isOutsideRadius = Boolean(
    distanceInfo &&
      deliveryRadiusKm > 0 &&
      distanceInfo.estimatedRoadKm > deliveryRadiusKm
  );

  const pinIcon = useMemo(
    () =>
      L.divIcon({
        className: 'dk-custom-map-pin',
        html: PIN_MARKER_HTML,
        iconSize: [34, 34],
        iconAnchor: [17, 32],
      }),
    []
  );

  const storeIcon = useMemo(
    () =>
      L.divIcon({
        className: 'dk-store-map-pin',
        html: STORE_MARKER_HTML,
        iconSize: [28, 28],
        iconAnchor: [14, 14],
      }),
    []
  );

  const runReverseLookup = useCallback(async (lat: number, lng: number) => {
    if (!onAddressDetectedRef.current) return;
    reverseAbortRef.current?.abort();
    const controller = new AbortController();
    reverseAbortRef.current = controller;
    setLookingUpAddress(true);
    try {
      const detected = await reverseGeocodeNominatim(lat, lng, controller.signal);
      if (controller.signal.aborted) return;
      if (detected) {
        onAddressDetectedRef.current?.(detected);
        const areaPreview = detected.area || detected.street || detected.city;
        if (areaPreview) {
          setStatusMessage(`Detected near ${areaPreview}. Please check House/Flat & Landmark.`);
        }
      }
    } finally {
      if (!controller.signal.aborted) {
        setLookingUpAddress(false);
      }
    }
  }, []);

  const commitPin = useCallback(
    (lat: number, lng: number, source: LocationSource, centerMap = false) => {
      const clean = sanitizeCoords(lat, lng);
      if (!clean) return;
      setErrorMessage('');
      if (source !== 'gps') {
        setGpsAccuracyMeters(null);
      }
      onChangeRef.current(clean, source);
      if (markerRef.current) {
        markerRef.current.setLatLng([clean.lat, clean.lng]);
      } else if (mapRef.current) {
        const m = L.marker([clean.lat, clean.lng], {
          icon: pinIcon,
          draggable: true,
        }).addTo(mapRef.current);
        m.on('dragend', () => {
          const pos = m.getLatLng();
          commitPin(pos.lat, pos.lng, 'map_pin', false);
        });
        markerRef.current = m;
      }
      if (centerMap && mapRef.current) {
        mapRef.current.setView([clean.lat, clean.lng], Math.max(mapRef.current.getZoom(), 16), {
          animate: true,
        });
      }
      void runReverseLookup(clean.lat, clean.lng);
    },
    [pinIcon, runReverseLookup]
  );

  // Initialize Leaflet map once
  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const initialCenter = safeValue || safeStore;
    const map = L.map(el, {
      center: [initialCenter.lat, initialCenter.lng],
      zoom: safeValue ? 16 : 14,
      zoomControl: true,
      scrollWheelZoom: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap',
    }).addTo(map);

    storeLayerRef.current = L.layerGroup().addTo(map);

    if (safeValue) {
      const marker = L.marker([safeValue.lat, safeValue.lng], {
        icon: pinIcon,
        draggable: true,
      }).addTo(map);
      marker.on('dragend', () => {
        const pos = marker.getLatLng();
        commitPin(pos.lat, pos.lng, 'map_pin', false);
      });
      markerRef.current = marker;
    }

    map.on('click', (e: L.LeafletMouseEvent) => {
      commitPin(e.latlng.lat, e.latlng.lng, 'map_pin', false);
    });

    mapRef.current = map;

    // Crucial inside <dialog> sheets and tabs: re-measure once layout settles
    const invalidate = () => {
      map.invalidateSize({ animate: false });
    };
    const timer = window.setTimeout(invalidate, 150);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(invalidate) : null;
    ro?.observe(el);

    return () => {
      window.clearTimeout(timer);
      ro?.disconnect();
      reverseAbortRef.current?.abort();
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
      storeLayerRef.current = null;
    };
    // Intentionally mount Leaflet once; dynamic updates are handled by effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep external value changes synced to the marker
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!safeValue) {
      if (markerRef.current) {
        markerRef.current.remove();
        markerRef.current = null;
      }
      return;
    }
    if (markerRef.current) {
      const current = markerRef.current.getLatLng();
      if (Math.abs(current.lat - safeValue.lat) > 1e-6 || Math.abs(current.lng - safeValue.lng) > 1e-6) {
        markerRef.current.setLatLng([safeValue.lat, safeValue.lng]);
      }
    } else {
      const marker = L.marker([safeValue.lat, safeValue.lng], {
        icon: pinIcon,
        draggable: true,
      }).addTo(map);
      marker.on('dragend', () => {
        const pos = marker.getLatLng();
        commitPin(pos.lat, pos.lng, 'map_pin', false);
      });
      markerRef.current = marker;
    }
  }, [safeValue, pinIcon, commitPin]);

  // Keep store reference marker + radius circle updated
  useEffect(() => {
    const layer = storeLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    if (!showStoreReference) return;

    if (deliveryRadiusKm > 0) {
      // Approximate visual ring in straight-line meters matching our 1.3x scooter road estimate
      const visualRadiusMeters = Math.round((deliveryRadiusKm / 1.3) * 1000);
      L.circle([safeStore.lat, safeStore.lng], {
        radius: visualRadiusMeters,
        color: '#0C831F',
        weight: 1.5,
        dashArray: '5 5',
        fillColor: '#0C831F',
        fillOpacity: 0.08,
      }).addTo(layer);
    }

    L.marker([safeStore.lat, safeStore.lng], {
      icon: storeIcon,
      interactive: false,
    }).addTo(layer);
  }, [showStoreReference, safeStore, deliveryRadiusKm, storeIcon]);

  const handleUseCurrentLocation = () => {
    setErrorMessage('');
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setErrorMessage('Your browser does not support GPS location. Please tap your house on the map.');
      return;
    }
    setLocatingGps(true);
    setStatusMessage('Asking your device for GPS location...');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocatingGps(false);
        const accuracy = Math.round(pos.coords.accuracy || 0);
        setGpsAccuracyMeters(accuracy > 0 ? accuracy : null);
        commitPin(pos.coords.latitude, pos.coords.longitude, 'gps', true);
        setStatusMessage(
          accuracy > 40
            ? `GPS spot found (±${accuracy} m). Slide the pin slightly if your gate is nearby.`
            : `GPS spot locked accurately${accuracy > 0 ? ` (±${accuracy} m)` : ''}.`
        );
      },
      (err) => {
        setLocatingGps(false);
        setStatusMessage('');
        if (err.code === err.PERMISSION_DENIED) {
          setErrorMessage('Location permission was denied. You can still tap or drag the pin on the map.');
        } else if (err.code === err.TIMEOUT) {
          setErrorMessage('GPS took too long. Move near a window or tap your house directly on the map.');
        } else {
          setErrorMessage('Could not read GPS location right now. Please tap your spot on the map.');
        }
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 15000 }
    );
  };

  const handleRecenter = () => {
    const map = mapRef.current;
    if (!map) return;
    const target = safeValue || safeStore;
    map.setView([target.lat, target.lng], safeValue ? 16 : 14, { animate: true });
  };

  return (
    <div className="rounded-2xl border border-[#DCE1EA] bg-[#F8FAFC] p-3 space-y-2.5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-extrabold text-neutral-900 flex items-center gap-1.5">
            <MapPin className="w-3.5 h-3.5 text-[#0C831F] shrink-0" />
            <span>{title}</span>
          </p>
          <p className="text-[11px] text-neutral-600 mt-0.5 leading-snug">{subtitle}</p>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleRecenter}
            aria-label="Center map"
            className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-white border border-[#DCE1EA] text-neutral-700 hover:bg-neutral-100 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleUseCurrentLocation}
            disabled={locatingGps}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0C831F] px-3 py-1.5 text-[11px] font-extrabold text-white hover:bg-[#0A6B19] cursor-pointer disabled:opacity-60 min-h-[32px]"
          >
            {locatingGps ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Crosshair className="w-3.5 h-3.5" />
            )}
            <span>{locatingGps ? 'Finding...' : gpsButtonLabel}</span>
          </button>
        </div>
      </div>

      <div
        ref={containerRef}
        role="region"
        aria-label={ariaLabel}
        className={`relative w-full ${heightClassName} rounded-xl overflow-hidden border border-[#DCE1EA] bg-[#EEF2F6] z-0`}
      />

      {/* Distance, accuracy & coordinates readout */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-1.5">
          {safeValue ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-white border border-[#DCE1EA] px-2.5 py-0.5 font-mono-num font-bold text-neutral-700">
              {safeValue.lat.toFixed(5)}, {safeValue.lng.toFixed(5)}
            </span>
          ) : (
            <span className="text-neutral-500 font-semibold">
              No pin dropped yet — tap anywhere on the map.
            </span>
          )}
          {gpsAccuracyMeters !== null && (
            <span className="rounded-full bg-blue-50 border border-blue-200 px-2 py-0.5 font-bold text-blue-700">
              ±{gpsAccuracyMeters} m GPS
            </span>
          )}
          {lookingUpAddress && (
            <span className="inline-flex items-center gap-1 text-neutral-500 font-semibold">
              <Loader2 className="w-3 h-3 animate-spin" />
              Filling area...
            </span>
          )}
        </div>

        {distanceInfo && (
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-extrabold border ${
              isOutsideRadius
                ? 'bg-amber-50 border-amber-300 text-amber-900'
                : 'bg-[#F0F9F1] border-[#0C831F]/30 text-[#0C831F]'
            }`}
          >
            {isOutsideRadius ? (
              <AlertCircle className="w-3 h-3 shrink-0" />
            ) : (
              <CheckCircle2 className="w-3 h-3 shrink-0" />
            )}
            <span>
              ~{formatDistanceLabel(distanceInfo.estimatedRoadKm)} from store
              {isOutsideRadius ? ` (beyond ${deliveryRadiusKm} km)` : ''}
            </span>
          </span>
        )}
      </div>

      {/* Polite screen-reader & visual feedback for GPS / Nominatim lookups */}
      {(statusMessage || errorMessage) && (
        <p
          role="status"
          aria-live="polite"
          className={`text-[11px] font-semibold leading-snug ${
            errorMessage ? 'text-red-700' : 'text-neutral-600'
          }`}
        >
          {errorMessage || statusMessage}
        </p>
      )}
    </div>
  );
};

export default LocationPinPicker;
