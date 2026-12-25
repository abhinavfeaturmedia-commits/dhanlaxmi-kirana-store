import React, { useEffect, useState } from 'react';
import { Edit2, KeyRound, Loader2, Plus, Trash2 } from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import { GENERATED_IMAGES } from '../../data/seedCatalog';
import { hashDriverPin, isValidDriverPin, normalizeIndianPhone } from '../../utils/deliveryAuth';
import { formatINR, validateIndianPhone } from '../../utils/pricing';
import { AppleSwitch } from '../ui/AppleSwitch';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { DatePicker } from '../ui/DatePicker';
import { SelectDropdown } from '../ui/SelectDropdown';
import { ImageUploadControl } from './ImageUploadControl';
import { TimePicker } from '../ui/TimePicker';
import { UpiQrMatrix } from '../UpiQrMatrix';
import { DEFAULT_STORE_COORDS, getStoreCoords } from '../../utils/location';
import type { Banner, Coupon, DeliveryZone, StaffMember, StaffRole } from '../../types/commerce';

const LocationPinPicker = React.lazy(() => import('../maps/LocationPinPicker'));

const BANNER_IMAGES = [
  { label: 'Fresh Morning Produce', url: GENERATED_IMAGES.heroProduce },
  { label: 'Staples & Pantry', url: GENERATED_IMAGES.heroStaples },
  { label: 'Dairy & Bakery', url: GENERATED_IMAGES.dairyBakery },
  { label: 'Spices & Kolhapur Masalas', url: GENERATED_IMAGES.spicesMasalas },
  { label: 'Snacks & Beverages', url: GENERATED_IMAGES.snacksBeverages },
];

export const AdminDelivery: React.FC = () => {
  const {
    storeSettings,
    deliveryZones,
    updateStoreSettings,
    upsertDeliveryZone,
    deleteDeliveryZone,
  } = useStore();

  const [ruleDraft, setRuleDraft] = useState({
    deliveryRadiusKm: storeSettings.deliveryRadiusKm,
    defaultDeliveryFee: storeSettings.defaultDeliveryFee,
    freeDeliveryThreshold: storeSettings.freeDeliveryThreshold,
    minOrderValue: storeSettings.minOrderValue,
    enforceDeliveryRadius: Boolean(storeSettings.enforceDeliveryRadius),
  });
  const [savingRules, setSavingRules] = useState(false);

  useEffect(() => {
    setRuleDraft({
      deliveryRadiusKm: storeSettings.deliveryRadiusKm,
      defaultDeliveryFee: storeSettings.defaultDeliveryFee,
      freeDeliveryThreshold: storeSettings.freeDeliveryThreshold,
      minOrderValue: storeSettings.minOrderValue,
      enforceDeliveryRadius: Boolean(storeSettings.enforceDeliveryRadius),
    });
  }, [
    storeSettings.deliveryRadiusKm,
    storeSettings.defaultDeliveryFee,
    storeSettings.freeDeliveryThreshold,
    storeSettings.minOrderValue,
    storeSettings.enforceDeliveryRadius,
  ]);

  const [confirmZoneDelete, setConfirmZoneDelete] = useState<DeliveryZone | null>(null);

  const [zoneForm, setZoneForm] = useState<DeliveryZone>({
    id: '',
    pincode: '',
    areaName: '',
    deliveryFee: 20,
    freeDeliveryThreshold: 299,
    minOrderValue: 99,
    estimatedMins: 180,
    active: true,
  });

  const [savingZone, setSavingZone] = useState(false);

  const handleSaveRules = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingRules) return;
    setSavingRules(true);
    try {
      await updateStoreSettings({
        deliveryRadiusKm: Math.max(1, Number(ruleDraft.deliveryRadiusKm) || 1),
        defaultDeliveryFee: Math.max(0, Number(ruleDraft.defaultDeliveryFee) || 0),
        freeDeliveryThreshold: Math.max(0, Number(ruleDraft.freeDeliveryThreshold) || 0),
        minOrderValue: Math.max(0, Number(ruleDraft.minOrderValue) || 0),
        enforceDeliveryRadius: ruleDraft.enforceDeliveryRadius,
      });
    } finally {
      setSavingRules(false);
    }
  };

  const existingZoneMatch = deliveryZones.find(
    (z) => z.pincode === zoneForm.pincode.trim() && z.id !== zoneForm.id
  );

  const handleAddZone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^[1-9][0-9]{5}$/.test(zoneForm.pincode) || savingZone) return;
    setSavingZone(true);
    try {
      await upsertDeliveryZone({
        ...zoneForm,
        id: existingZoneMatch?.id || zoneForm.id || `zone-${zoneForm.pincode}`,
      });
      setZoneForm({
        id: '',
        pincode: '',
        areaName: '',
        deliveryFee: 20,
        freeDeliveryThreshold: 299,
        minOrderValue: 99,
        estimatedMins: 180,
        active: true,
      });
    } finally {
      setSavingZone(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold text-neutral-950 tracking-tight">Delivery &amp; Serviceability</h1>
          <p className="text-xs text-neutral-500 mt-0.5">
            Control live delivery availability, supported PIN codes, minimum order rules, and operating timings
          </p>
        </div>
        <button
          type="button"
          onClick={() => void updateStoreSettings({ deliveryEnabled: !storeSettings.deliveryEnabled })}
          className={`apple-btn rounded-full px-4 py-2.5 text-xs font-bold min-h-[40px] cursor-pointer shadow-sm ${
            storeSettings.deliveryEnabled
              ? 'bg-[#16A34A] text-white hover:bg-[#15803D] shadow-emerald-600/20'
              : 'bg-[#0C831F] text-white hover:bg-[#0A6B19] shadow-[#0C831F]/20'
          }`}
        >
          {storeSettings.deliveryEnabled ? 'Delivery Active (Click to Pause)' : 'Delivery Paused (Click to Resume)'}
        </button>
      </div>

      {/* Global Delivery Rules (Explicit Save prevents partial-typing writes) */}
      <form onSubmit={handleSaveRules} className="apple-surface rounded-2xl p-5 space-y-4 text-xs">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div>
            <label className="block font-bold text-neutral-700 mb-1.5">Radius (km)</label>
            <input
              type="number"
              min={1}
              value={ruleDraft.deliveryRadiusKm}
              onChange={(e) =>
                setRuleDraft((d) => ({ ...d, deliveryRadiusKm: Number(e.target.value) }))
              }
              className="apple-input w-full rounded-xl px-3.5 py-2 font-mono-num min-h-[40px]"
            />
          </div>
          <div>
            <label className="block font-bold text-neutral-700 mb-1.5">Default Fee (₹)</label>
            <input
              type="number"
              min={0}
              value={ruleDraft.defaultDeliveryFee}
              onChange={(e) =>
                setRuleDraft((d) => ({ ...d, defaultDeliveryFee: Number(e.target.value) }))
              }
              className="apple-input w-full rounded-xl px-3.5 py-2 font-mono-num min-h-[40px]"
            />
          </div>
          <div>
            <label className="block font-bold text-neutral-700 mb-1.5">Free Delivery Above (₹)</label>
            <input
              type="number"
              min={0}
              value={ruleDraft.freeDeliveryThreshold}
              onChange={(e) =>
                setRuleDraft((d) => ({ ...d, freeDeliveryThreshold: Number(e.target.value) }))
              }
              className="apple-input w-full rounded-xl px-3.5 py-2 font-mono-num min-h-[40px]"
            />
          </div>
          <div>
            <label className="block font-bold text-neutral-700 mb-1.5">Min Order Value (₹)</label>
            <input
              type="number"
              min={0}
              value={ruleDraft.minOrderValue}
              onChange={(e) =>
                setRuleDraft((d) => ({ ...d, minOrderValue: Number(e.target.value) }))
              }
              className="apple-input w-full rounded-xl px-3.5 py-2 font-mono-num min-h-[40px]"
            />
          </div>
        </div>
        <div className="rounded-2xl border border-[#EAECEF] bg-[#F8FAFC] px-4 py-3">
          <AppleSwitch
            checked={ruleDraft.enforceDeliveryRadius}
            onChange={(checked) =>
              setRuleDraft((d) => ({ ...d, enforceDeliveryRadius: checked }))
            }
            label="Block orders beyond delivery radius"
            description="When OFF (recommended first), far pins only show a warning. Turn ON once your shop map pin is exact."
            accent="orange"
            size="sm"
            labelPosition="left"
          />
        </div>
        <div className="flex justify-end">
          <button
            type="submit"
            disabled={savingRules}
            className="apple-btn-primary inline-flex items-center gap-1.5 rounded-full px-5 py-2 font-bold min-h-[38px] cursor-pointer disabled:opacity-60"
          >
            {savingRules && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {savingRules ? 'Saving...' : 'Save Delivery Rules'}
          </button>
        </div>
      </form>

      {/* Add / Edit PIN Code Zone */}
      <form onSubmit={handleAddZone} className="apple-surface rounded-2xl p-5 space-y-3 text-xs">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-extrabold text-neutral-950">
            {zoneForm.id ? `Edit PIN Zone (${zoneForm.pincode})` : 'Add Supported PIN Code'}
          </h2>
          {zoneForm.id && (
            <button
              type="button"
              onClick={() =>
                setZoneForm({
                  id: '',
                  pincode: '',
                  areaName: '',
                  deliveryFee: 20,
                  freeDeliveryThreshold: 299,
                  minOrderValue: 99,
                  estimatedMins: 180,
                  active: true,
                })
              }
              className="text-xs font-semibold text-neutral-600 hover:underline cursor-pointer"
            >
              Cancel Edit
            </button>
          )}
        </div>
        {existingZoneMatch && (
          <p role="status" className="text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-1.5">
            PIN {existingZoneMatch.pincode} already exists ({existingZoneMatch.areaName}). Saving will update that zone instead of creating a duplicate.
          </p>
        )}
        <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5">
          <input
            type="text"
            required
            maxLength={6}
            placeholder="PIN (6 digits)"
            value={zoneForm.pincode}
            onChange={(e) => setZoneForm((z) => ({ ...z, pincode: e.target.value.replace(/\D/g, '') }))}
            className="apple-input rounded-xl px-3.5 py-2 font-mono-num min-h-[40px]"
          />
          <input
            type="text"
            required
            placeholder="Area Name"
            value={zoneForm.areaName}
            onChange={(e) => setZoneForm((z) => ({ ...z, areaName: e.target.value }))}
            className="apple-input sm:col-span-2 rounded-xl px-3.5 py-2 min-h-[40px]"
          />
          <input
            type="number"
            min={0}
            placeholder="Fee ₹"
            value={zoneForm.deliveryFee}
            onChange={(e) => setZoneForm((z) => ({ ...z, deliveryFee: Number(e.target.value) }))}
            className="apple-input rounded-xl px-3.5 py-2 font-mono-num min-h-[40px]"
          />
          <input
            type="number"
            min={5}
            placeholder="Lead mins (180+ for 3h)"
            value={zoneForm.estimatedMins}
            onChange={(e) => setZoneForm((z) => ({ ...z, estimatedMins: Number(e.target.value) }))}
            className="apple-input rounded-xl px-3.5 py-2 font-mono-num min-h-[40px]"
          />
          <button
            type="submit"
            disabled={savingZone}
            className="apple-btn-primary inline-flex items-center justify-center gap-1.5 rounded-full px-4 py-2 font-bold min-h-[40px] cursor-pointer disabled:opacity-60"
          >
            {savingZone ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
            {savingZone ? 'Saving...' : zoneForm.id || existingZoneMatch ? 'Update PIN' : 'Add PIN'}
          </button>
        </div>
      </form>

      {/* Supported PIN Codes List */}
      <div className="apple-surface rounded-2xl divide-y divide-neutral-100 overflow-hidden">
        {deliveryZones.map((zone) => (
          <div key={zone.id} className="px-4 sm:px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs hover:bg-neutral-50/70 transition-colors">
            <div>
              <p className="font-bold text-neutral-900 font-mono-num">
                {zone.pincode} · <span className="font-sans">{zone.areaName}</span>
              </p>
              <p className="text-neutral-500 mt-0.5">
                Fee {formatINR(zone.deliveryFee)} · Free above {formatINR(zone.freeDeliveryThreshold)} · Min{' '}
                {formatINR(zone.minOrderValue)} · Same-Day lead{' '}
                {zone.estimatedMins >= 60
                  ? `${Math.round((zone.estimatedMins / 60) * 10) / 10}h (${zone.estimatedMins}m)`
                  : `${zone.estimatedMins}m`}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label={`Edit zone ${zone.pincode}`}
                onClick={() => setZoneForm(zone)}
                className="apple-btn p-2 rounded-full text-neutral-500 hover:bg-[#F0F9F1] hover:text-[#0C831F] cursor-pointer"
              >
                <Edit2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => void upsertDeliveryZone({ ...zone, active: !zone.active })}
                className={`apple-btn rounded-full px-3 py-1.5 font-bold cursor-pointer ${
                  zone.active ? 'bg-emerald-50 text-[#16A34A]' : 'bg-neutral-100 text-neutral-500'
                }`}
              >
                {zone.active ? 'Active' : 'Paused'}
              </button>
              <button
                type="button"
                aria-label={`Delete zone ${zone.pincode}`}
                onClick={() => setConfirmZoneDelete(zone)}
                className="apple-btn p-2 rounded-full text-neutral-400 hover:bg-red-50 hover:text-red-600 cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          </div>
        ))}
      </div>

      <ConfirmDialog
        open={Boolean(confirmZoneDelete)}
        title={`Remove PIN zone ${confirmZoneDelete?.pincode}?`}
        description={`Customers in ${confirmZoneDelete?.areaName || 'this area'} will no longer be able to place delivery orders once this PIN code is deleted.`}
        confirmLabel="Remove PIN Zone"
        cancelLabel="Cancel"
        tone="danger"
        onCancel={() => setConfirmZoneDelete(null)}
        onConfirm={async () => {
          if (!confirmZoneDelete) return;
          await deleteDeliveryZone(confirmZoneDelete.id);
          setConfirmZoneDelete(null);
        }}
      />
    </div>
  );
};

export const AdminOffers: React.FC = () => {
  const { coupons, categories, products, upsertCoupon, deleteCoupon, showToast } = useStore();
  const blankCoupon = (): Coupon => ({
    id: '',
    code: '',
    title: '',
    discountType: 'percentage',
    discountValue: 10,
    maxDiscount: 100,
    minOrderValue: 199,
    scopeType: 'store',
    scopeId: '',
    expiresAt: '2027-06-30',
    active: true,
    createdAt: '',
  });
  const [form, setForm] = useState<Coupon>(blankCoupon);
  const [savingCoupon, setSavingCoupon] = useState(false);
  const [confirmDeleteCoupon, setConfirmDeleteCoupon] = useState<Coupon | null>(null);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.code.trim() || !form.title.trim() || savingCoupon) return;
    if (form.scopeType !== 'store' && !form.scopeId) {
      showToast(`Please choose a target ${form.scopeType} for this coupon.`);
      return;
    }
    setSavingCoupon(true);
    try {
      await upsertCoupon({
        ...form,
        maxDiscount: form.discountType === 'percentage' ? form.maxDiscount || 0 : undefined,
        expiresAt: form.expiresAt.includes('T') ? form.expiresAt : `${form.expiresAt}T23:59:59.000Z`,
      });
      setForm(blankCoupon());
    } finally {
      setSavingCoupon(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-extrabold text-neutral-950 tracking-tight">Offers &amp; Coupons</h1>
        <p className="text-xs text-neutral-500 mt-0.5">
          Create percentage or flat coupon codes with max discount caps, store/category/product scoping, and expiry dates
        </p>
      </div>

      <form onSubmit={handleSave} className="apple-surface rounded-2xl p-5 space-y-4 text-xs">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-extrabold text-neutral-950">
            {form.id ? `Edit Offer (${form.code})` : 'Create Promotional Offer'}
          </h2>
          {form.id && (
            <button
              type="button"
              onClick={() => setForm(blankCoupon())}
              className="text-xs font-semibold text-neutral-600 hover:underline cursor-pointer"
            >
              Cancel Edit
            </button>
          )}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <input
            type="text"
            required
            placeholder="Coupon Code (e.g. DIWALI20)"
            value={form.code}
            onChange={(e) => setForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))}
            className="apple-input rounded-xl px-3.5 py-2 font-mono-num uppercase min-h-[40px]"
          />
          <input
            type="text"
            required
            placeholder="Offer Title"
            value={form.title}
            onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
            className="apple-input sm:col-span-2 rounded-xl px-3.5 py-2 min-h-[40px]"
          />
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-6 gap-3">
          <SelectDropdown
            value={form.discountType}
            onChange={(val) => setForm((f) => ({ ...f, discountType: val }))}
            ariaLabel="Discount type"
            className="w-full"
            options={[
              { value: 'percentage', label: 'Percentage (%)' },
              { value: 'fixed', label: 'Fixed Amount (₹)' },
            ]}
          />
          <input
            type="number"
            min={1}
            required
            placeholder="Value"
            value={form.discountValue}
            onChange={(e) => setForm((f) => ({ ...f, discountValue: Number(e.target.value) }))}
            className="apple-input rounded-xl px-3.5 py-2 font-mono-num min-h-[40px]"
          />
          <input
            type="number"
            min={0}
            disabled={form.discountType !== 'percentage'}
            placeholder="Max Cap ₹"
            value={form.discountType === 'percentage' ? (form.maxDiscount ?? '') : ''}
            onChange={(e) =>
              setForm((f) => ({ ...f, maxDiscount: Number(e.target.value) || undefined }))
            }
            className="apple-input rounded-xl px-3.5 py-2 font-mono-num min-h-[40px] disabled:opacity-45"
          />
          <input
            type="number"
            min={0}
            placeholder="Min Order ₹"
            value={form.minOrderValue}
            onChange={(e) => setForm((f) => ({ ...f, minOrderValue: Number(e.target.value) }))}
            className="apple-input rounded-xl px-3.5 py-2 font-mono-num min-h-[40px]"
          />
          <SelectDropdown
            value={form.scopeType}
            onChange={(val) => setForm((f) => ({ ...f, scopeType: val, scopeId: '' }))}
            ariaLabel="Coupon scope"
            className="w-full"
            options={[
              { value: 'store', label: 'Entire Store' },
              { value: 'category', label: 'Specific Category' },
              { value: 'product', label: 'Specific Product' },
            ]}
          />
          <DatePicker
            value={form.expiresAt.slice(0, 10)}
            onChange={(val) => setForm((f) => ({ ...f, expiresAt: val }))}
            ariaLabel="Coupon expiry date"
            align="right"
            className="w-full"
          />
        </div>
        {form.scopeType === 'category' && (
          <SelectDropdown
            value={form.scopeId || ''}
            onChange={(val) => setForm((f) => ({ ...f, scopeId: val }))}
            ariaLabel="Coupon target category"
            placeholder="Choose category..."
            className="w-full sm:w-72"
            options={categories.map((c) => ({ value: c.id, label: c.name }))}
          />
        )}
        {form.scopeType === 'product' && (
          <SelectDropdown
            value={form.scopeId || ''}
            onChange={(val) => setForm((f) => ({ ...f, scopeId: val }))}
            ariaLabel="Coupon target product"
            placeholder="Choose product..."
            searchable
            searchPlaceholder="Search product..."
            className="w-full sm:w-80"
            options={products
              .filter((p) => !p.archived)
              .map((p) => ({ value: p.id, label: p.name, secondary: p.sku }))}
          />
        )}
        <button
          type="submit"
          disabled={savingCoupon}
          className="apple-btn-primary inline-flex items-center gap-1.5 rounded-full px-6 py-2.5 font-bold min-h-[40px] cursor-pointer disabled:opacity-60"
        >
          {savingCoupon && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
          {savingCoupon ? 'Saving...' : form.id ? 'Update Coupon' : 'Save Coupon'}
        </button>
      </form>

      <div className="apple-surface rounded-2xl divide-y divide-neutral-100 overflow-hidden">
        {coupons.map((c) => (
          <div key={c.id} className="px-4 sm:px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs hover:bg-neutral-50/70 transition-colors">
            <div>
              <p className="font-bold text-neutral-950 font-mono-num">
                {c.code} · <span className="font-sans font-semibold">{c.title}</span>
              </p>
              <p className="text-neutral-500 mt-0.5">
                {c.discountType === 'percentage'
                  ? `${c.discountValue}% off${c.maxDiscount ? ` (up to ${formatINR(c.maxDiscount)})` : ''}`
                  : `${formatINR(c.discountValue)} off`}{' '}
                · Min {formatINR(c.minOrderValue)} · Scope: {c.scopeType} · Expires{' '}
                {new Date(c.expiresAt).toLocaleDateString('en-IN')}
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-label={`Edit coupon ${c.code}`}
                onClick={() => setForm({ ...c, expiresAt: c.expiresAt.slice(0, 10) })}
                className="apple-btn p-2 rounded-full text-neutral-500 hover:bg-[#F0F9F1] hover:text-[#0C831F] cursor-pointer"
              >
                <Edit2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => void upsertCoupon({ ...c, active: !c.active })}
                className={`apple-btn rounded-full px-3 py-1.5 font-bold cursor-pointer ${
                  c.active ? 'bg-emerald-50 text-[#16A34A]' : 'bg-neutral-100 text-neutral-500'
                }`}
              >
                {c.active ? 'Active' : 'Inactive'}
              </button>
              <button
                type="button"
                aria-label={`Delete coupon ${c.code}`}
                onClick={() => setConfirmDeleteCoupon(c)}
                className="apple-btn p-2 rounded-full text-neutral-400 hover:bg-red-50 hover:text-red-600 cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          </div>
        ))}
      </div>

      <ConfirmDialog
        open={Boolean(confirmDeleteCoupon)}
        title={`Delete coupon "${confirmDeleteCoupon?.code}"?`}
        description="Shoppers will no longer be able to apply or auto-unlock this discount code at checkout."
        confirmLabel="Delete Coupon"
        cancelLabel="Cancel"
        tone="danger"
        onCancel={() => setConfirmDeleteCoupon(null)}
        onConfirm={async () => {
          if (!confirmDeleteCoupon) return;
          await deleteCoupon(confirmDeleteCoupon.id);
          setConfirmDeleteCoupon(null);
        }}
      />
    </div>
  );
};

export const AdminSettings: React.FC = () => {
  const { storeSettings, banners, categories, updateStoreSettings, upsertBanner, deleteBanner } = useStore();
  const [draft, setDraft] = useState(storeSettings);

  useEffect(() => {
    setDraft(storeSettings);
  }, [storeSettings]);
  const [newBanner, setNewBanner] = useState<Banner>({
    id: '',
    title: '',
    subtitle: '',
    ctaLabel: 'Shop Now',
    targetCategoryId: categories[0]?.id || '',
    imageUrl: GENERATED_IMAGES.heroProduce,
    sortOrder: banners.length + 1,
    active: true,
  });

  const [savingSettings, setSavingSettings] = useState(false);
  const [addingBanner, setAddingBanner] = useState(false);
  const [confirmDeleteBanner, setConfirmDeleteBanner] = useState<Banner | null>(null);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingSettings) return;
    setSavingSettings(true);
    try {
      await updateStoreSettings(draft);
    } finally {
      setSavingSettings(false);
    }
  };

  const handleAddBanner = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBanner.title.trim() || addingBanner) return;
    setAddingBanner(true);
    try {
      await upsertBanner(newBanner);
      setNewBanner({
        id: '',
        title: '',
        subtitle: '',
        ctaLabel: 'Shop Now',
        targetCategoryId: categories[0]?.id || '',
        imageUrl: GENERATED_IMAGES.heroStaples,
        sortOrder: banners.length + 2,
        active: true,
      });
    } finally {
      setAddingBanner(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-extrabold text-neutral-950 tracking-tight">Store Settings &amp; Banners</h1>
        <p className="text-xs text-neutral-500 mt-0.5">
          Configure store identity, timings, holiday mode, UPI/COD options, GST tax, and homepage carousel banners
        </p>
      </div>

      <form onSubmit={handleSaveSettings} className="apple-surface rounded-2xl p-5 space-y-4 text-xs">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block font-bold text-neutral-700 mb-1.5">Store Name</label>
            <input
              type="text"
              required
              value={draft.storeName}
              onChange={(e) => setDraft({ ...draft, storeName: e.target.value })}
              className="apple-input w-full rounded-xl px-3.5 py-2 text-sm min-h-[42px]"
            />
          </div>
          <div>
            <label className="block font-bold text-neutral-700 mb-1.5">Tagline</label>
            <input
              type="text"
              value={draft.tagline}
              onChange={(e) => setDraft({ ...draft, tagline: e.target.value })}
              className="apple-input w-full rounded-xl px-3.5 py-2 text-sm min-h-[42px]"
            />
          </div>
        </div>

        <div>
          <label className="block font-bold text-neutral-700 mb-1.5">Store Address</label>
          <input
            type="text"
            value={draft.address}
            onChange={(e) => setDraft({ ...draft, address: e.target.value })}
            className="apple-input w-full rounded-xl px-3.5 py-2 text-sm min-h-[42px]"
          />
        </div>

        {(() => {
          const savedStore = getStoreCoords(storeSettings);
          const draftStore = getStoreCoords(draft);
          const pinChanged =
            Math.abs(savedStore.lat - draftStore.lat) > 1e-6 ||
            Math.abs(savedStore.lng - draftStore.lng) > 1e-6;
          return (
            <div className="space-y-2">
              <React.Suspense
                fallback={
                  <div className="rounded-2xl border border-[#DCE1EA] bg-[#F8FAFC] p-4 flex items-center justify-center gap-2 text-xs text-neutral-600 h-44">
                    <Loader2 className="w-4 h-4 animate-spin text-[#0C831F]" />
                    Loading shop pin map...
                  </div>
                }
              >
                <LocationPinPicker
                  value={draftStore}
                  showStoreReference={false}
                  heightClassName="h-52 sm:h-60"
                  title="Shop Map Pin (Starting Point for All Distances)"
                  subtitle="Search your landmark, tap Use Shop GPS, or slide the green pin straight onto Dhanlaxmi Kirana Store's shutter door."
                  gpsButtonLabel="Use Shop GPS"
                  ariaLabel="Shop location pin map"
                  onChange={(coords) =>
                    setDraft((prev) => ({
                      ...prev,
                      storeLat: coords.lat,
                      storeLng: coords.lng,
                    }))
                  }
                />
              </React.Suspense>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="text-neutral-600 font-mono-num">
                  Saved shop coords: {savedStore.lat.toFixed(5)}, {savedStore.lng.toFixed(5)}
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  {pinChanged && (
                    <span className="rounded-full bg-amber-50 border border-amber-300 px-2.5 py-0.5 font-bold text-amber-900">
                      Unsaved pin change — click Save Store Settings below
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      setDraft((prev) => ({
                        ...prev,
                        storeLat: DEFAULT_STORE_COORDS.lat,
                        storeLng: DEFAULT_STORE_COORDS.lng,
                      }))
                    }
                    className="font-bold text-[#0C831F] hover:underline cursor-pointer"
                  >
                    Reset to Rankala Tower
                  </button>
                </div>
              </div>
            </div>
          );
        })()}

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div>
            <label className="block font-bold text-neutral-700 mb-1.5">Phone</label>
            <input
              type="text"
              value={draft.phone}
              onChange={(e) => setDraft({ ...draft, phone: e.target.value })}
              className="apple-input w-full rounded-xl px-3.5 py-2 font-mono-num min-h-[40px]"
            />
          </div>
          <div>
            <label className="block font-bold text-neutral-700 mb-1.5">WhatsApp</label>
            <input
              type="text"
              value={draft.whatsapp}
              onChange={(e) => setDraft({ ...draft, whatsapp: e.target.value })}
              className="apple-input w-full rounded-xl px-3.5 py-2 font-mono-num min-h-[40px]"
            />
          </div>
          <div>
            <label className="block font-bold text-neutral-700 mb-1.5">Opens At</label>
            <TimePicker
              value={draft.openTime}
              onChange={(val) => setDraft({ ...draft, openTime: val })}
              ariaLabel="Store opening time"
              className="w-full"
            />
          </div>
          <div>
            <label className="block font-bold text-neutral-700 mb-1.5">Closes At</label>
            <TimePicker
              value={draft.closeTime}
              onChange={(val) => setDraft({ ...draft, closeTime: val })}
              ariaLabel="Store closing time"
              className="w-full"
            />
          </div>
        </div>
        <p className="text-[11px] text-neutral-500 -mt-2">
          Store timings control Checkout&apos;s Same-Day (3+ hrs prior) cutoff and 7-day delivery slots.
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block font-bold text-neutral-700 mb-1.5">Store UPI ID (VPA)</label>
            <input
              type="text"
              value={draft.upiId}
              onChange={(e) => setDraft({ ...draft, upiId: e.target.value })}
              className="apple-input w-full rounded-xl px-3.5 py-2 font-mono-num min-h-[40px]"
            />
          </div>
          <div>
            <label className="block font-bold text-neutral-700 mb-1.5">UPI Payee Name</label>
            <input
              type="text"
              value={draft.upiPayeeName || ''}
              onChange={(e) => setDraft({ ...draft, upiPayeeName: e.target.value })}
              placeholder="KARANDE AVDHUT DHANAJI"
              className="apple-input w-full rounded-xl px-3.5 py-2 min-h-[40px]"
            />
          </div>
          <div>
            <label className="block font-bold text-neutral-700 mb-1.5">GSTIN</label>
            <input
              type="text"
              value={draft.gstNumber}
              onChange={(e) => setDraft({ ...draft, gstNumber: e.target.value })}
              className="apple-input w-full rounded-xl px-3.5 py-2 font-mono-num min-h-[40px]"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-start">
          <div className="sm:col-span-2 space-y-3">
            <div>
              <ImageUploadControl
                label="Store UPI QR Image"
                value={draft.upiQrImageUrl || ''}
                onChange={(url) => setDraft({ ...draft, upiQrImageUrl: url })}
                folder="banners"
              />
            </div>
            <div className="max-w-[180px]">
              <label className="block font-bold text-neutral-700 mb-1.5">Default GST %</label>
              <input
                type="number"
                min={0}
                max={28}
                value={draft.taxRatePercent}
                onChange={(e) => setDraft({ ...draft, taxRatePercent: Number(e.target.value) })}
                className="apple-input w-full rounded-xl px-3.5 py-2 font-mono-num min-h-[40px]"
              />
            </div>
          </div>
          <div className="rounded-2xl border border-[#EAECEF] bg-[#F8FAFC] p-3 flex flex-col items-center gap-2">
            <span className="text-[11px] font-bold text-neutral-600">Active Checkout UPI QR</span>
            <UpiQrMatrix
              value={`upi://pay?pa=${draft.upiId}`}
              size={120}
              qrImageUrl={draft.upiQrImageUrl}
              payeeName={draft.upiPayeeName || draft.storeName}
            />
          </div>
        </div>

        <div className="rounded-2xl border border-[#EAECEF] bg-[#F8FAFC] divide-y divide-black/[0.05] px-4">
          <div className="py-3">
            <AppleSwitch
              checked={draft.upiEnabled}
              onChange={(checked) => setDraft({ ...draft, upiEnabled: checked })}
              label="Enable UPI & UPI QR Payments"
              description="Accept instant Google Pay, PhonePe, Paytm, and QR transfers at checkout"
              accent="green"
              size="sm"
              labelPosition="left"
            />
          </div>
          <div className="py-3">
            <AppleSwitch
              checked={draft.codEnabled}
              onChange={(checked) => setDraft({ ...draft, codEnabled: checked })}
              label="Enable Cash on Delivery (COD)"
              description="Allow neighbourhood customers to pay in cash or UPI upon doorstep arrival"
              accent="green"
              size="sm"
              labelPosition="left"
            />
          </div>
          <div className="py-3">
            <AppleSwitch
              checked={draft.holidayMode}
              onChange={(checked) => setDraft({ ...draft, holidayMode: checked })}
              label="Holiday Mode"
              description="Temporarily pause new checkout orders while keeping the storefront browsable"
              accent="orange"
              size="sm"
              labelPosition="left"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={savingSettings}
          className="apple-btn-primary inline-flex items-center gap-1.5 rounded-full px-6 py-2.5 font-bold min-h-[42px] cursor-pointer disabled:opacity-60"
        >
          {savingSettings && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
          {savingSettings ? 'Saving Settings...' : 'Save Store Settings'}
        </button>
      </form>

      {/* Homepage Banners */}
      <div className="apple-surface rounded-2xl p-5 space-y-4 text-xs">
        <h2 className="text-sm font-extrabold text-neutral-950">Homepage Promotional Banners</h2>
        <div className="divide-y divide-neutral-100">
          {banners.map((b) => (
            <div key={b.id} className="py-3 flex items-center justify-between gap-3">
              <div>
                <p className="font-bold text-neutral-900">
                  {b.title}{' '}
                  <span className="ml-1 rounded-full bg-[#F0F9F1] px-2 py-0.5 text-[10px] font-bold text-[#0A6B19]">
                    {b.ctaLabel || 'Shop Now'}
                  </span>
                </p>
                <p className="text-neutral-500 mt-0.5">
                  {b.subtitle}
                  {b.targetCategoryId
                    ? ` · Links to ${categories.find((c) => c.id === b.targetCategoryId)?.name || b.targetCategoryId}`
                    : ''}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  aria-label={`Edit banner ${b.title}`}
                  onClick={() => setNewBanner(b)}
                  className="apple-btn p-2 rounded-full text-neutral-500 hover:bg-[#F0F9F1] hover:text-[#0C831F] cursor-pointer"
                >
                  <Edit2 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => void upsertBanner({ ...b, active: !b.active })}
                  className={`apple-btn rounded-full px-3 py-1.5 font-bold cursor-pointer ${
                    b.active ? 'bg-emerald-50 text-[#16A34A]' : 'bg-neutral-100 text-neutral-500'
                  }`}
                >
                  {b.active ? 'Active' : 'Hidden'}
                </button>
                <button
                  type="button"
                  aria-label={`Delete banner ${b.title}`}
                  onClick={() => setConfirmDeleteBanner(b)}
                  className="apple-btn p-2 rounded-full text-neutral-400 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>

        <form onSubmit={handleAddBanner} className="space-y-3 pt-3 border-t border-black/[0.05]">
          <div className="flex items-center justify-between">
            <span className="font-bold text-neutral-800">
              {newBanner.id ? `Edit Banner (${newBanner.title})` : 'Add Homepage Banner'}
            </span>
            {newBanner.id && (
              <button
                type="button"
                onClick={() =>
                  setNewBanner({
                    id: '',
                    title: '',
                    subtitle: '',
                    ctaLabel: 'Shop Now',
                    targetCategoryId: categories[0]?.id || '',
                    imageUrl: GENERATED_IMAGES.heroProduce,
                    sortOrder: banners.length + 1,
                    active: true,
                  })
                }
                className="text-neutral-500 hover:underline cursor-pointer"
              >
                Cancel Edit
              </button>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <input
              type="text"
              required
              placeholder="Banner headline"
              value={newBanner.title}
              onChange={(e) => setNewBanner({ ...newBanner, title: e.target.value })}
              className="apple-input rounded-xl px-3.5 py-2 min-h-[40px]"
            />
            <input
              type="text"
              placeholder="Subtitle"
              value={newBanner.subtitle}
              onChange={(e) => setNewBanner({ ...newBanner, subtitle: e.target.value })}
              className="apple-input rounded-xl px-3.5 py-2 min-h-[40px]"
            />
            <input
              type="text"
              placeholder="Button label (e.g. Shop Now)"
              value={newBanner.ctaLabel}
              onChange={(e) => setNewBanner({ ...newBanner, ctaLabel: e.target.value })}
              className="apple-input rounded-xl px-3.5 py-2 min-h-[40px]"
            />
            <SelectDropdown
              value={newBanner.targetCategoryId || ''}
              onChange={(val) => setNewBanner({ ...newBanner, targetCategoryId: val })}
              ariaLabel="Banner target category"
              placeholder="Target aisle..."
              className="w-full"
              options={categories.map((c) => ({ value: c.id, label: c.name }))}
            />
            <div className="sm:col-span-2">
              <ImageUploadControl
                label="Banner Artwork"
                value={newBanner.imageUrl}
                onChange={(val) => setNewBanner({ ...newBanner, imageUrl: val })}
                folder="banners"
                presets={BANNER_IMAGES}
                maxDimension={1400}
                targetMaxBytes={180 * 1024}
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={addingBanner}
            className="apple-btn inline-flex items-center justify-center gap-1.5 rounded-full bg-neutral-900 px-5 py-2 font-bold text-white hover:bg-neutral-800 min-h-[40px] cursor-pointer disabled:opacity-60"
          >
            {addingBanner && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {addingBanner ? 'Saving...' : newBanner.id ? 'Update Banner' : 'Add Banner'}
          </button>
        </form>
      </div>

      <ConfirmDialog
        open={Boolean(confirmDeleteBanner)}
        title={`Delete banner "${confirmDeleteBanner?.title}"?`}
        description="This removes the promotional hero banner from your storefront home carousel."
        confirmLabel="Delete Banner"
        cancelLabel="Cancel"
        tone="danger"
        onCancel={() => setConfirmDeleteBanner(null)}
        onConfirm={async () => {
          if (!confirmDeleteBanner) return;
          await deleteBanner(confirmDeleteBanner.id);
          setConfirmDeleteBanner(null);
        }}
      />
    </div>
  );
};

export const AdminStaff: React.FC = () => {
  const { staff, auditLogs, upsertStaffMember, deleteStaffMember, showToast } = useStore();
  const [form, setForm] = useState({
    name: '',
    email: '',
    phone: '',
    pin: '',
    role: 'order_manager' as StaffRole,
  });

  const [addingStaff, setAddingStaff] = useState(false);
  const [editingPinForId, setEditingPinForId] = useState<string | null>(null);
  const [editPinPhone, setEditPinPhone] = useState('');
  const [editPinValue, setEditPinValue] = useState('');
  const [savingPin, setSavingPin] = useState(false);
  const [confirmDeleteStaff, setConfirmDeleteStaff] = useState<StaffMember | null>(null);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (addingStaff) return;
    if (!form.name.trim()) {
      showToast('Enter the full name for the staff account.');
      return;
    }

    const cleanPhone = normalizeIndianPhone(form.phone);
    if (form.role === 'delivery_driver') {
      if (!validateIndianPhone(cleanPhone)) {
        showToast('Enter a valid 10-digit Indian mobile number for the delivery partner.');
        return;
      }
      if (!isValidDriverPin(form.pin)) {
        showToast('Enter a 4 to 6 digit numeric login PIN for the delivery partner.');
        return;
      }
    } else if (!form.email.trim()) {
      showToast('Enter an email address for this backoffice staff account.');
      return;
    }

    const emailSlug = form.name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '.')
      .replace(/^\.|\.$/g, '');
    const resolvedEmail =
      form.email.trim().toLowerCase() ||
      `${emailSlug || 'rider'}.${cleanPhone}@dhanlaxmikirana.in`;

    setAddingStaff(true);
    try {
      const now = new Date().toISOString();
      const pinHash =
        form.role === 'delivery_driver' && form.pin.trim()
          ? await hashDriverPin(cleanPhone, form.pin.trim())
          : undefined;
      const member: StaffMember = {
        id: '',
        name: form.name.trim(),
        email: resolvedEmail,
        ...(cleanPhone ? { phone: cleanPhone } : {}),
        ...(pinHash ? { pinHash } : {}),
        role: form.role,
        active: true,
        createdAt: now,
        updatedAt: now,
      };
      await upsertStaffMember(member);
      setForm({ name: '', email: '', phone: '', pin: '', role: 'order_manager' });
    } finally {
      setAddingStaff(false);
    }
  };

  const handleSaveDriverPin = async (member: StaffMember) => {
    if (savingPin) return;
    const cleanPhone = normalizeIndianPhone(editPinPhone);
    const cleanPin = editPinValue.trim();
    if (!validateIndianPhone(cleanPhone)) {
      showToast('Enter a valid 10-digit Indian mobile number.');
      return;
    }
    if (!isValidDriverPin(cleanPin)) {
      showToast('Enter a 4 to 6 digit numeric PIN.');
      return;
    }
    setSavingPin(true);
    try {
      const pinHash = await hashDriverPin(cleanPhone, cleanPin);
      await upsertStaffMember({
        ...member,
        phone: cleanPhone,
        pinHash,
      });
      setEditingPinForId(null);
      setEditPinPhone('');
      setEditPinValue('');
    } finally {
      setSavingPin(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-extrabold text-neutral-950 tracking-tight">Staff, Delivery Partners &amp; Audit Logs</h1>
        <p className="text-xs text-neutral-500 mt-0.5">
          Manage role-based staff &amp; delivery partner logins (with hashed PINs) and review immutable administrative actions
        </p>
      </div>

      <form onSubmit={handleAdd} className="apple-surface rounded-2xl p-5 space-y-3 text-xs">
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <input
            type="text"
            required
            placeholder="Staff / Rider Full Name"
            value={form.name}
            onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
            className="apple-input rounded-xl px-3.5 py-2 min-h-[40px]"
          />
          <input
            type="email"
            required={form.role !== 'delivery_driver'}
            placeholder={
              form.role === 'delivery_driver'
                ? 'Email (optional for PIN login)'
                : 'Email Address (for Google / ID)'
            }
            value={form.email}
            onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
            className="apple-input rounded-xl px-3.5 py-2 min-h-[40px]"
          />
          <SelectDropdown
            value={form.role}
            onChange={(val) => setForm((f) => ({ ...f, role: val }))}
            ariaLabel="New staff role"
            className="w-full"
            options={[
              { value: 'owner', label: 'Owner / Super Admin' },
              { value: 'manager', label: 'Manager' },
              { value: 'inventory_manager', label: 'Inventory Manager' },
              { value: 'order_manager', label: 'Order Manager' },
              { value: 'delivery_driver', label: 'Delivery Partner (Rider)' },
            ]}
          />
          <button
            type="submit"
            disabled={addingStaff}
            className="apple-btn-primary inline-flex items-center justify-center gap-1.5 rounded-full px-4 py-2 font-bold min-h-[40px] cursor-pointer disabled:opacity-60"
          >
            {addingStaff && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {addingStaff ? 'Adding...' : 'Add Staff Account'}
          </button>
        </div>

        {form.role === 'delivery_driver' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-black/[0.05]">
            <input
              type="tel"
              required
              maxLength={10}
              inputMode="numeric"
              placeholder="10-digit Rider Mobile *"
              value={form.phone}
              onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value.replace(/\D/g, '').slice(0, 10) }))}
              className="apple-input rounded-xl px-3.5 py-2 font-mono-num min-h-[40px]"
            />
            <input
              type="password"
              required
              minLength={4}
              maxLength={6}
              inputMode="numeric"
              placeholder="4-6 Digit Driver Login PIN *"
              value={form.pin}
              onChange={(e) => setForm((f) => ({ ...f, pin: e.target.value.replace(/\D/g, '').slice(0, 6) }))}
              className="apple-input rounded-xl px-3.5 py-2 font-mono-num min-h-[40px]"
            />
          </div>
        )}
      </form>

      <div className="apple-surface rounded-2xl divide-y divide-neutral-100 overflow-hidden">
        {staff.map((m) => {
          const isEditingPin = editingPinForId === m.id;
          return (
            <div key={m.id} className="px-5 py-3.5 text-xs hover:bg-neutral-50/70 transition-colors space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="font-bold text-neutral-900">{m.name}</p>
                  <p className="text-neutral-500 font-mono-num mt-0.5">
                    {m.email}
                    {m.phone ? ` · +91 ${m.phone}` : ''}
                    {m.role === 'delivery_driver' && (
                      <span className={m.pinHash ? ' text-[#0C831F] font-semibold' : ' text-[#B45309] font-semibold'}>
                        {m.pinHash ? ' · PIN Active' : ' · PIN Needed'}
                      </span>
                    )}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <SelectDropdown
                    value={m.role}
                    ariaLabel={`Role for ${m.name}`}
                    onChange={(val) => {
                      void upsertStaffMember({ ...m, role: val });
                      if (val === 'delivery_driver' && !m.pinHash) {
                        setEditingPinForId(m.id);
                        setEditPinPhone(m.phone || '');
                        setEditPinValue('');
                      }
                    }}
                    surface="white"
                    size="sm"
                    align="right"
                    className="min-w-[175px]"
                    options={[
                      { value: 'owner', label: 'Owner' },
                      { value: 'manager', label: 'Manager' },
                      { value: 'inventory_manager', label: 'Inventory Manager' },
                      { value: 'order_manager', label: 'Order Manager' },
                      { value: 'delivery_driver', label: 'Delivery Partner' },
                    ]}
                  />
                  {m.role === 'delivery_driver' && (
                    <button
                      type="button"
                      onClick={() => {
                        if (isEditingPin) {
                          setEditingPinForId(null);
                        } else {
                          setEditingPinForId(m.id);
                          setEditPinPhone(m.phone || '');
                          setEditPinValue('');
                        }
                      }}
                      className="apple-btn inline-flex items-center gap-1 rounded-full border border-[#0C831F]/25 bg-[#F0F9F1] px-3 py-1.5 font-bold text-[#0A6B19] hover:bg-emerald-100/70 cursor-pointer"
                    >
                      <KeyRound className="w-3 h-3" />
                      <span>{m.pinHash ? 'Reset PIN' : 'Set PIN'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void upsertStaffMember({ ...m, active: !m.active })}
                    className={`apple-btn rounded-full px-3 py-1.5 font-bold cursor-pointer ${
                      m.active ? 'bg-emerald-50 text-[#16A34A]' : 'bg-neutral-100 text-neutral-500'
                    }`}
                  >
                    {m.active ? 'Active' : 'Suspended'}
                  </button>
                  {m.role !== 'owner' && (
                    <button
                      type="button"
                      aria-label={`Remove ${m.name}`}
                      onClick={() => setConfirmDeleteStaff(m)}
                      className="apple-btn p-2 rounded-full text-neutral-400 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>

              {isEditingPin && m.role === 'delivery_driver' && (
                <div className="rounded-xl border border-[#EAECEF] bg-[#F8FAFC] p-3 flex flex-wrap items-center gap-2">
                  <input
                    type="tel"
                    inputMode="numeric"
                    maxLength={16}
                    placeholder="10-digit Rider Mobile *"
                    value={editPinPhone}
                    onChange={(e) => {
                      const d = e.target.value.replace(/\D/g, '');
                      setEditPinPhone(d.length > 10 ? d.slice(-10) : d);
                    }}
                    className="apple-input rounded-lg px-3 py-1.5 font-mono-num min-h-[36px] flex-1 min-w-[160px]"
                  />
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="New 4-6 digit PIN *"
                    value={editPinValue}
                    onChange={(e) => setEditPinValue(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    className="apple-input rounded-lg px-3 py-1.5 font-mono-num min-h-[36px] w-40"
                  />
                  <button
                    type="button"
                    disabled={savingPin}
                    onClick={() => void handleSaveDriverPin(m)}
                    className="apple-btn-primary rounded-full px-4 py-1.5 font-bold min-h-[36px] cursor-pointer disabled:opacity-60"
                  >
                    {savingPin ? 'Saving...' : 'Save PIN'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingPinForId(null)}
                    className="apple-btn-secondary rounded-full px-3 py-1.5 font-semibold min-h-[36px] cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Audit Logs */}
      <div className="apple-surface rounded-2xl overflow-hidden p-2 sm:p-0">
        <div className="px-3 sm:px-5 py-3.5 border-b border-black/[0.06]">
          <h2 id="audit-trail-heading" className="text-sm font-extrabold text-neutral-950">Administrative Audit Trail</h2>
        </div>
        <div
          tabIndex={0}
          role="region"
          aria-labelledby="audit-trail-heading"
          className="responsive-table-region"
        >
          <table
            className="responsive-table text-xs"
            style={
              {
                '--col-2': '"Actor"',
                '--col-3': '"Action"',
                '--col-4': '"Summary"',
              } as React.CSSProperties
            }
          >
            <caption className="sr-only">Immutable staff and admin audit logs</caption>
            <thead className="bg-neutral-50/95 border-b border-black/[0.06] text-neutral-500">
              <tr>
                <th scope="col" className="px-5 py-3 font-semibold">Time</th>
                <th scope="col" className="px-4 py-3 font-semibold">Actor</th>
                <th scope="col" className="px-4 py-3 font-semibold">Action</th>
                <th scope="col" className="px-5 py-3 font-semibold">Summary</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {auditLogs.slice(0, 20).map((log) => (
                <tr key={log.id} className="hover:bg-neutral-50/90 transition-colors">
                  <th scope="row" className="px-5 py-3 text-neutral-500 font-medium whitespace-nowrap tabular-nums">
                    {new Date(log.createdAt).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' })}
                  </th>
                  <td className="px-4 py-3 text-neutral-700 font-medium">
                    {log.actorEmail} ({log.actorRole})
                  </td>
                  <td className="px-4 py-3 font-mono-num text-neutral-600">{log.action}</td>
                  <td className="px-5 py-3 text-neutral-800">{log.summary}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <ConfirmDialog
        open={Boolean(confirmDeleteStaff)}
        title={`Remove staff member "${confirmDeleteStaff?.name}"?`}
        description="They will immediately lose backoffice/rider portal access. Their past audit log entries remain intact."
        confirmLabel="Remove Staff"
        cancelLabel="Cancel"
        tone="danger"
        onCancel={() => setConfirmDeleteStaff(null)}
        onConfirm={async () => {
          if (!confirmDeleteStaff) return;
          await deleteStaffMember(confirmDeleteStaff.id);
          setConfirmDeleteStaff(null);
        }}
      />
    </div>
  );
};
