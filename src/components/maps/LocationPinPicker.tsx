import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  AlertCircle,
  CheckCircle2,
  Crosshair,
  Loader2,
  MapPin,
  RotateCcw,
  Search,
  Trash2,
  WifiOff,
  X,
} from 'lucide-react';
import type { LocationSource } from '../../types/commerce';
import {
  DEFAULT_STORE_COORDS,
  calculateDistanceKm,
  formatDistanceLabel,
  isFarFromStore,
  reverseGeocodeNominatim,
  sanitizeCoords,
  searchLocationsNominatim,
  type LatLng,
  type LocationSearchResult,
  type ReverseGeocodeResult,
} from '../../utils/location';

export interface LocationPinPickerProps {
  /** Current pinned coordinates (null/undefined before customer drops a pin). */
  value: LatLng | null;
  /** Called whenever user clicks the map, drags the pin, picks a search result, or taps Use My Location. */
  onChange: (coords: LatLng, source: LocationSource) => void;
  /** Optional callback to clear an accidental pin. */
  onClear?: () => void;
  /** Optional reverse-geocoded address callback (called politely after drag/click/GPS/search). */
  onAddressDetected?: (detected: ReverseGeocodeResult) => void;
  /** Store pin used to measure distance and optionally display the shop marker + radius ring. */
  storeCoords?: LatLng;
  /** Delivery radius in km (shown as a light green circle when showStoreReference is true). */
  deliveryRadiusKm?: number;
  /** Show shop pin + radius circle + distance readout (true for customer, false when picking the shop itself). */
  showStoreReference?: boolean;
  /** Show free OpenStreetMap area/road/PIN search box above the map. */
  showSearch?: boolean;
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
  onClear,
  onAddressDetected,
  storeCoords = DEFAULT_STORE_COORDS,
  deliveryRadiusKm = 5,
  showStoreReference = true,
  showSearch = true,
  heightClassName = 'h-56 sm:h-64',
  title = 'Pin Your Exact Gate on Map',
  subtitle = 'Search your area, tap "Use My Location", or slide the green pin onto your gate.',
  gpsButtonLabel = 'Use My Location',
  ariaLabel = 'Interactive delivery location map',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const storeLayerRef = useRef<L.LayerGroup | null>(null);
  const reverseAbortRef = useRef<AbortController | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);
  const isMountedRef = useRef(true);
  const lastInternalPinRef = useRef<LatLng | null>(null);
  const tileErrorCountRef = useRef(0);
  const tileLoadedRef = useRef(false);
  const onChangeRef = useRef(onChange);
  const onAddressDetectedRef = useRef(onAddressDetected);

  onChangeRef.current = onChange;
  onAddressDetectedRef.current = onAddressDetected;

  const [locatingGps, setLocatingGps] = useState(false);
  const [lookingUpAddress, setLookingUpAddress] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [gpsAccuracyMeters, setGpsAccuracyMeters] = useState<number | null>(null);
  const [tilesOffline, setTilesOffline] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<LocationSearchResult[]>([]);
  const [searchNotice, setSearchNotice] = useState('');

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
  const isFarAway = Boolean(
    distanceInfo && isFarFromStore(distanceInfo.estimatedRoadKm, deliveryRadiusKm)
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

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const runReverseLookup = useCallback(async (lat: number, lng: number) => {
    if (!onAddressDetectedRef.current) return;
    reverseAbortRef.current?.abort();
    const controller = new AbortController();
    reverseAbortRef.current = controller;
    setLookingUpAddress(true);
    try {
      const detected = await reverseGeocodeNominatim(lat, lng, controller.signal);
      if (controller.signal.aborted || !isMountedRef.current) return;
      if (detected) {
        onAddressDetectedRef.current?.(detected);
        const areaPreview = detected.area || detected.street || detected.city;
        if (areaPreview) {
          setStatusMessage(`Detected near ${areaPreview}. Please verify House/Flat & Landmark.`);
        } else {
          setStatusMessage('Pin saved. Please type your House/Flat & Area below.');
        }
      } else {
        setStatusMessage('Pin saved! Could not auto-fetch street name — please enter your address below.');
      }
    } finally {
      if (!controller.signal.aborted && isMountedRef.current) {
        setLookingUpAddress(false);
      }
    }
  }, []);

  const commitPin = useCallback(
    (
      lat: number,
      lng: number,
      source: LocationSource,
      options?: { centerMap?: boolean; zoom?: number; skipReverse?: boolean }
    ) => {
      const clean = sanitizeCoords(lat, lng);
      if (!clean) {
        setErrorMessage('Invalid map coordinates received. Please tap a spot in Kolhapur.');
        return;
      }
      setErrorMessage('');
      setSearchNotice('');
      if (source !== 'gps') {
        setGpsAccuracyMeters(null);
      }
      lastInternalPinRef.current = clean;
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
          commitPin(pos.lat, pos.lng, 'map_pin', { centerMap: false });
        });
        markerRef.current = m;
      }
      if (options?.centerMap && mapRef.current) {
        const targetZoom = options.zoom ?? Math.max(mapRef.current.getZoom(), 16);
        mapRef.current.setView([clean.lat, clean.lng], targetZoom, { animate: true });
      }
      if (!options?.skipReverse) {
        void runReverseLookup(clean.lat, clean.lng);
      } else {
        reverseAbortRef.current?.abort();
        setLookingUpAddress(false);
      }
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

    const tileLayer = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap',
    }).addTo(map);

    tileLayer.on('tileload', () => {
      tileLoadedRef.current = true;
      tileErrorCountRef.current = 0;
      if (isMountedRef.current) setTilesOffline(false);
    });
    tileLayer.on('tileerror', () => {
      tileErrorCountRef.current += 1;
      if (!tileLoadedRef.current && tileErrorCountRef.current >= 3 && isMountedRef.current) {
        setTilesOffline(true);
      }
    });

    storeLayerRef.current = L.layerGroup().addTo(map);

    if (safeValue) {
      const marker = L.marker([safeValue.lat, safeValue.lng], {
        icon: pinIcon,
        draggable: true,
      }).addTo(map);
      marker.on('dragend', () => {
        const pos = marker.getLatLng();
        commitPin(pos.lat, pos.lng, 'map_pin', { centerMap: false });
      });
      markerRef.current = marker;
    }

    map.on('click', (e: L.LeafletMouseEvent) => {
      commitPin(e.latlng.lat, e.latlng.lng, 'map_pin', { centerMap: false });
    });

    mapRef.current = map;

    // Crucial inside <dialog> sheets and animated panels: re-measure as layout settles
    const invalidate = () => {
      map.invalidateSize({ animate: false });
    };
    map.whenReady(() => {
      window.requestAnimationFrame(invalidate);
    });
    const timer1 = window.setTimeout(invalidate, 150);
    const timer2 = window.setTimeout(invalidate, 380);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(invalidate) : null;
    ro?.observe(el);

    return () => {
      window.clearTimeout(timer1);
      window.clearTimeout(timer2);
      ro?.disconnect();
      reverseAbortRef.current?.abort();
      searchAbortRef.current?.abort();
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
      storeLayerRef.current = null;
    };
    // Intentionally mount Leaflet once; dynamic updates are handled by effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep external value changes synced to the marker AND pan smoothly when changed externally
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!safeValue) {
      lastInternalPinRef.current = null;
      if (markerRef.current) {
        markerRef.current.remove();
        markerRef.current = null;
      }
      return;
    }

    const wasInternal =
      lastInternalPinRef.current &&
      Math.abs(lastInternalPinRef.current.lat - safeValue.lat) <= 1e-6 &&
      Math.abs(lastInternalPinRef.current.lng - safeValue.lng) <= 1e-6;

    if (markerRef.current) {
      const current = markerRef.current.getLatLng();
      const moved =
        Math.abs(current.lat - safeValue.lat) > 1e-6 ||
        Math.abs(current.lng - safeValue.lng) > 1e-6;
      if (moved) {
        markerRef.current.setLatLng([safeValue.lat, safeValue.lng]);
        if (!wasInternal) {
          map.setView([safeValue.lat, safeValue.lng], Math.max(map.getZoom(), 15), {
            animate: true,
          });
        }
      }
    } else {
      const marker = L.marker([safeValue.lat, safeValue.lng], {
        icon: pinIcon,
        draggable: true,
      }).addTo(map);
      marker.on('dragend', () => {
        const pos = marker.getLatLng();
        commitPin(pos.lat, pos.lng, 'map_pin', { centerMap: false });
      });
      markerRef.current = marker;
      if (!wasInternal) {
        map.setView([safeValue.lat, safeValue.lng], Math.max(map.getZoom(), 15), {
          animate: true,
        });
      }
    }
  }, [safeValue, pinIcon, commitPin]);

  // Keep store reference marker + radius circle updated
  useEffect(() => {
    const layer = storeLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    if (!showStoreReference) return;

    if (deliveryRadiusKm > 0) {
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
    if (typeof window !== 'undefined' && !window.isSecureContext) {
      setErrorMessage(
        'GPS requires a secure HTTPS link on phones. Search your area above or tap your house on the map.'
      );
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setErrorMessage('Your browser does not support GPS location. Search your area or tap the map.');
      return;
    }
    setLocatingGps(true);
    setStatusMessage('Asking your device for GPS location...');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (!isMountedRef.current) return;
        setLocatingGps(false);
        const clean = sanitizeCoords(pos.coords.latitude, pos.coords.longitude);
        if (!clean) {
          setStatusMessage('');
          setErrorMessage('Your device returned an invalid GPS spot. Please search or tap your house on the map.');
          return;
        }
        const accuracy = Math.round(pos.coords.accuracy || 0);
        setGpsAccuracyMeters(accuracy > 0 ? accuracy : null);
        commitPin(clean.lat, clean.lng, 'gps', { centerMap: true, zoom: accuracy > 150 ? 15 : 17 });
        if (accuracy > 150) {
          setStatusMessage(
            `Rough area fix found (±${accuracy} m). Search your street or drag the pin onto your gate.`
          );
        } else if (accuracy > 40) {
          setStatusMessage(
            `GPS spot found (±${accuracy} m). Slide the pin slightly if your gate is nearby.`
          );
        } else {
          setStatusMessage(
            `GPS spot locked accurately${accuracy > 0 ? ` (±${accuracy} m)` : ''}.`
          );
        }
      },
      (err) => {
        if (!isMountedRef.current) return;
        setLocatingGps(false);
        setStatusMessage('');
        if (err.code === err.PERMISSION_DENIED) {
          setErrorMessage(
            'Location permission was blocked. Enable it in browser settings, search your area above, or tap the map.'
          );
        } else if (err.code === err.TIMEOUT) {
          setErrorMessage(
            'GPS took too long. Search your area above, move near a window, or tap directly on the map.'
          );
        } else {
          setErrorMessage('Could not read GPS location right now. Please search your area or tap the map.');
        }
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 15000 }
    );
  };

  const handleSearch = async () => {
    const q = searchQuery.trim();
    if (q.length < 2) {
      setSearchNotice('Type at least 2 letters (e.g. Rajarampuri, Rankala, 416001).');
      setSearchResults([]);
      return;
    }
    searchAbortRef.current?.abort();
    const controller = new AbortController();
    searchAbortRef.current = controller;
    setSearching(true);
    setSearchNotice('');
    setErrorMessage('');
    try {
      const results = await searchLocationsNominatim(q, controller.signal);
      if (controller.signal.aborted || !isMountedRef.current) return;
      setSearchResults(results);
      if (results.length === 0) {
        setSearchNotice('No places found. Try a nearby landmark, Peth name, or 6-digit PIN.');
      }
    } finally {
      if (!controller.signal.aborted && isMountedRef.current) {
        setSearching(false);
      }
    }
  };

  const handlePickSearchResult = (place: LocationSearchResult) => {
    setSearchResults([]);
    setSearchQuery(place.title);
    setSearchNotice('');
    commitPin(place.lat, place.lng, 'map_pin', {
      centerMap: true,
      zoom: 17,
      skipReverse: true,
    });
    onAddressDetectedRef.current?.(place.address);
    setStatusMessage(`Pinned near ${place.title}. Drag the green pin onto your exact gate.`);
  };

  const handleClearPin = () => {
    reverseAbortRef.current?.abort();
    setLookingUpAddress(false);
    setGpsAccuracyMeters(null);
    setErrorMessage('');
    setStatusMessage('Pin cleared. Tap the map, search, or use GPS to set a new spot.');
    lastInternalPinRef.current = null;
    if (markerRef.current) {
      markerRef.current.remove();
      markerRef.current = null;
    }
    onClear?.();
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
          {onClear && safeValue && (
            <button
              type="button"
              onClick={handleClearPin}
              aria-label="Clear dropped pin"
              title="Clear pin"
              className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-white border border-[#DCE1EA] text-neutral-600 hover:text-red-600 hover:border-red-200 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={handleRecenter}
            aria-label="Center map"
            title="Center map"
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

      {/* Free OpenStreetMap Place / Area / PIN Search (uses role="search" div to stay safe inside parent <form>s) */}
      {showSearch && (
        <div
          className="space-y-1.5"
          onKeyDown={(e) => {
            if (e.key === 'Escape' && searchResults.length > 0) {
              e.preventDefault();
              e.stopPropagation();
              setSearchResults([]);
            }
          }}
        >
          <div role="search" aria-label="Search Kolhapur area or landmark" className="flex items-center gap-1.5">
            <div className="relative flex-1 min-w-0">
              <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  if (!e.target.value.trim()) {
                    setSearchResults([]);
                    setSearchNotice('');
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    e.stopPropagation();
                    void handleSearch();
                  }
                }}
                placeholder="Search area, road, landmark or PIN (e.g. Rajarampuri)"
                aria-label="Search area, road, landmark or PIN"
                className="w-full h-9 rounded-lg border border-[#DCE1EA] bg-white pl-8 pr-8 text-[11px] sm:text-xs font-medium text-neutral-900 placeholder:text-neutral-400 focus:border-[#0C831F] focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  aria-label="Clear location search"
                  onClick={() => {
                    setSearchQuery('');
                    setSearchResults([]);
                    setSearchNotice('');
                  }}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full hover:bg-neutral-100 flex items-center justify-center text-neutral-500 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
            <button
              type="button"
              disabled={searching}
              onClick={() => void handleSearch()}
              className="h-9 rounded-lg border border-[#0C831F]/35 bg-white px-3 text-[11px] font-extrabold text-[#0C831F] hover:bg-[#F0F9F1] shrink-0 inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
            >
              {searching ? <Loader2 className="w-3 h-3 animate-spin" /> : null}
              <span>{searching ? 'Searching' : 'Find'}</span>
            </button>
          </div>

          {searchResults.length > 0 && (
            <ul
              role="listbox"
              aria-label="Matching places"
              className="rounded-xl border border-[#DCE1EA] bg-white divide-y divide-[#F1F3F7] max-h-44 overflow-y-auto shadow-sm"
            >
              {searchResults.map((place, idx) => (
                <li key={`${place.lat}-${place.lng}-${idx}`}>
                  <button
                    type="button"
                    onClick={() => handlePickSearchResult(place)}
                    className="w-full px-3 py-2 text-left hover:bg-[#F0F9F1] flex items-start gap-2 cursor-pointer"
                  >
                    <MapPin className="w-3.5 h-3.5 text-[#0C831F] mt-0.5 shrink-0" />
                    <span className="min-w-0">
                      <span className="block text-xs font-bold text-neutral-900 truncate">
                        {place.title}
                      </span>
                      <span className="block text-[10.5px] text-neutral-500 truncate">
                        {place.subtitle || place.displayName}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          {searchNotice && (
            <p className="text-[10.5px] font-semibold text-neutral-600">{searchNotice}</p>
          )}
        </div>
      )}

      <div className="relative">
        <div
          ref={containerRef}
          role="region"
          aria-label={ariaLabel}
          className={`relative w-full ${heightClassName} rounded-xl overflow-hidden border border-[#DCE1EA] bg-[#EEF2F6] z-0`}
        />
        {tilesOffline && (
          <div className="mt-1.5 rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-1.5 text-[11px] font-semibold text-amber-900 flex items-center gap-1.5">
            <WifiOff className="w-3.5 h-3.5 shrink-0" />
            <span>Map tiles could not load right now (check internet). You can still use GPS or type your address below.</span>
          </div>
        )}
      </div>

      {/* Distance, accuracy & coordinates readout */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-1.5">
          {safeValue ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-white border border-[#DCE1EA] px-2.5 py-0.5 font-mono-num font-bold text-neutral-700">
              {safeValue.lat.toFixed(5)}, {safeValue.lng.toFixed(5)}
            </span>
          ) : (
            <span className="text-neutral-500 font-semibold">
              No pin dropped yet — tap the map, search, or use GPS.
            </span>
          )}
          {gpsAccuracyMeters !== null && (
            <span
              className={`rounded-full px-2 py-0.5 font-bold border ${
                gpsAccuracyMeters > 150
                  ? 'bg-amber-50 border-amber-200 text-amber-800'
                  : 'bg-blue-50 border-blue-200 text-blue-700'
              }`}
            >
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
              isFarAway
                ? 'bg-red-50 border-red-200 text-red-700'
                : isOutsideRadius
                  ? 'bg-amber-50 border-amber-300 text-amber-900'
                  : 'bg-[#F0F9F1] border-[#0C831F]/30 text-[#0C831F]'
            }`}
          >
            {isFarAway || isOutsideRadius ? (
              <AlertCircle className="w-3 h-3 shrink-0" />
            ) : (
              <CheckCircle2 className="w-3 h-3 shrink-0" />
            )}
            <span>
              ~{formatDistanceLabel(distanceInfo.estimatedRoadKm)} from store
              {isFarAway
                ? ' (far from Kolhapur!)'
                : isOutsideRadius
                  ? ` (beyond ${deliveryRadiusKm} km)`
                  : ''}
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
