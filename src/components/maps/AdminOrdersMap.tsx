import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { MapPin, WifiOff } from 'lucide-react';
import type { Order, StoreSettings } from '../../types/commerce';
import {
  buildGoogleMapsDirectionsUrl,
  formatDistanceLabel,
  getAddressCoords,
  getAddressDistanceKm,
  getStoreCoords,
} from '../../utils/location';
import { formatINR } from '../../utils/pricing';

interface AdminOrdersMapProps {
  orders: Order[];
  storeSettings: StoreSettings;
  onSelectOrder?: (orderId: string) => void;
}

const STORE_MARKER_HTML = `
  <div style="
    width: 30px;
    height: 30px;
    border-radius: 9999px;
    background: #111827;
    border: 2.5px solid #F8CB46;
    color: #FFFFFF;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 13px;
    font-weight: 800;
    box-shadow: 0 4px 10px rgba(0,0,0,0.3);
  ">S</div>
`;

export const AdminOrdersMap: React.FC<AdminOrdersMapProps> = ({
  orders,
  storeSettings,
  onSelectOrder,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const tileLoadedRef = useRef(false);
  const tileErrorCountRef = useRef(0);
  const isMountedRef = useRef(true);
  const onSelectOrderRef = useRef(onSelectOrder);
  onSelectOrderRef.current = onSelectOrder;
  const [tilesOffline, setTilesOffline] = useState(false);

  const storeCoords = useMemo(() => getStoreCoords(storeSettings), [storeSettings]);
  const radiusKm = Math.max(0.5, Number(storeSettings.deliveryRadiusKm) || 5);

  const pinnedEntries = useMemo(() => {
    return orders
      .map((order) => {
        const coords = getAddressCoords(order.deliveryAddress);
        if (!coords) return null;
        const distanceKm = getAddressDistanceKm(order.deliveryAddress, storeSettings);
        const outsideRadius = typeof distanceKm === 'number' && distanceKm > radiusKm;
        return { order, coords, distanceKm, outsideRadius };
      })
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null);
  }, [orders, storeSettings, radiusKm]);

  const outsideCount = pinnedEntries.filter((e) => e.outsideRadius).length;
  const unpinnedCount = Math.max(0, orders.length - pinnedEntries.length);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    isMountedRef.current = true;
    const map = L.map(el, {
      center: [storeCoords.lat, storeCoords.lng],
      zoom: 13,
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

    layerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    const invalidate = () => map.invalidateSize({ animate: false });
    map.whenReady(() => window.requestAnimationFrame(invalidate));
    const timer = window.setTimeout(invalidate, 150);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(invalidate) : null;
    ro?.observe(el);

    return () => {
      isMountedRef.current = false;
      window.clearTimeout(timer);
      ro?.disconnect();
      map.remove();
      mapRef.current = null;
      layerRef.current = null;
    };
    // Mount map once; pins refresh in the effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer) return;
    layer.clearLayers();

    // Draw radius ring (visual straight-line ring matching 1.3x scooter road buffer)
    const visualRadiusMeters = Math.round((radiusKm / 1.3) * 1000);
    L.circle([storeCoords.lat, storeCoords.lng], {
      radius: visualRadiusMeters,
      color: '#0C831F',
      weight: 1.5,
      dashArray: '5 5',
      fillColor: '#0C831F',
      fillOpacity: 0.08,
    }).addTo(layer);

    const storeIcon = L.divIcon({
      className: 'dk-store-map-pin',
      html: STORE_MARKER_HTML,
      iconSize: [30, 30],
      iconAnchor: [15, 15],
    });
    const storeMarker = L.marker([storeCoords.lat, storeCoords.lng], { icon: storeIcon }).addTo(layer);
    const storePopup = document.createElement('div');
    storePopup.style.fontSize = '12px';
    const storeNameEl = document.createElement('strong');
    storeNameEl.textContent = storeSettings.storeName;
    storePopup.appendChild(storeNameEl);
    const storeMetaEl = document.createElement('div');
    storeMetaEl.textContent = `Delivery radius: ${radiusKm} km`;
    storePopup.appendChild(storeMetaEl);
    storeMarker.bindPopup(storePopup);

    const bounds = L.latLngBounds([[storeCoords.lat, storeCoords.lng]]);

    for (const { order, coords, distanceKm, outsideRadius } of pinnedEntries) {
      bounds.extend([coords.lat, coords.lng]);
      const isDelivered = order.status === 'Delivered';
      const isCancelled = order.status === 'Cancelled';
      const fillColor = outsideRadius
        ? '#DC2626'
        : isDelivered
          ? '#0C831F'
          : isCancelled
            ? '#9CA3AF'
            : '#D97706';

      const dot = L.circleMarker([coords.lat, coords.lng], {
        radius: 8,
        color: '#FFFFFF',
        weight: 2,
        fillColor,
        fillOpacity: 0.92,
      }).addTo(layer);

      // Build popup safely via DOM textContent (prevents HTML injection from customer fields)
      const popup = document.createElement('div');
      popup.style.fontSize = '12px';
      popup.style.minWidth = '160px';

      const title = document.createElement('strong');
      title.textContent = `#${order.orderNumber} · ${order.customerName}`;
      popup.appendChild(title);

      const meta = document.createElement('div');
      meta.style.marginTop = '2px';
      meta.textContent = `${order.status} · ${formatINR(order.grandTotal)}`;
      popup.appendChild(meta);

      const area = document.createElement('div');
      area.style.color = '#4B5563';
      area.textContent = `${order.deliveryAddress.area || order.deliveryAddress.pincode}${
        distanceKm !== null ? ` · ~${formatDistanceLabel(distanceKm)}` : ''
      }`;
      popup.appendChild(area);

      const actions = document.createElement('div');
      actions.style.display = 'flex';
      actions.style.flexWrap = 'wrap';
      actions.style.gap = '6px';
      actions.style.marginTop = '6px';

      if (onSelectOrderRef.current) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = 'View Order';
        btn.style.padding = '4px 8px';
        btn.style.borderRadius = '8px';
        btn.style.border = '1px solid #DCE1EA';
        btn.style.background = '#F0F9F1';
        btn.style.color = '#0C831F';
        btn.style.fontWeight = '700';
        btn.style.cursor = 'pointer';
        btn.addEventListener('click', () => {
          onSelectOrderRef.current?.(order.id);
        });
        actions.appendChild(btn);
      }

      const routeLink = document.createElement('a');
      routeLink.href = buildGoogleMapsDirectionsUrl(order.deliveryAddress, storeCoords);
      routeLink.target = '_blank';
      routeLink.rel = 'noopener noreferrer';
      routeLink.textContent = 'Google Maps';
      routeLink.style.padding = '4px 8px';
      routeLink.style.borderRadius = '8px';
      routeLink.style.border = '1px solid #DCE1EA';
      routeLink.style.background = '#F8FAFC';
      routeLink.style.color = '#111827';
      routeLink.style.fontWeight = '700';
      routeLink.style.textDecoration = 'none';
      actions.appendChild(routeLink);

      popup.appendChild(actions);

      dot.bindPopup(popup);
    }

    if (pinnedEntries.length > 0) {
      map.fitBounds(bounds.pad(0.2), { maxZoom: 15, animate: false });
    } else {
      map.setView([storeCoords.lat, storeCoords.lng], 13, { animate: false });
    }
  }, [pinnedEntries, storeCoords, radiusKm, storeSettings.storeName]);

  return (
    <div className="apple-surface rounded-2xl p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 font-extrabold text-neutral-900">
          <MapPin className="w-4 h-4 text-[#0C831F]" />
          <span>Customer &amp; Order Map (Current Page)</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
          <span className="rounded-full bg-[#F0F9F1] text-[#0C831F] px-2.5 py-0.5 border border-[#0C831F]/25">
            {pinnedEntries.length} pinned
          </span>
          {outsideCount > 0 && (
            <span className="rounded-full bg-red-50 text-red-700 px-2.5 py-0.5 border border-red-200">
              {outsideCount} beyond {radiusKm} km
            </span>
          )}
          {unpinnedCount > 0 && (
            <span className="rounded-full bg-neutral-100 text-neutral-600 px-2.5 py-0.5">
              {unpinnedCount} without pin
            </span>
          )}
        </div>
      </div>

      <div
        ref={containerRef}
        role="region"
        aria-label="Map showing store location, delivery radius, and pinned customer orders"
        className="w-full h-72 sm:h-80 rounded-xl overflow-hidden border border-[#DCE1EA] bg-[#EEF2F6] z-0"
      />
      {tilesOffline && (
        <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-[11px] font-semibold text-amber-900 flex items-center gap-1.5">
          <WifiOff className="w-3.5 h-3.5 shrink-0" />
          <span>Map tiles could not load right now. Use each order&apos;s Google Maps Route button instead.</span>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3 text-[11px] text-neutral-600 font-semibold">
        <span className="inline-flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-full bg-[#111827] ring-2 ring-[#F8CB46]" />
          Shop Pin
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-full bg-[#D97706]" />
          Active Order
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-full bg-[#0C831F]" />
          Delivered
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-full bg-[#DC2626]" />
          Beyond Radius
        </span>
      </div>
    </div>
  );
};

export default AdminOrdersMap;
