import React, { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Edit2, Loader2, Plus, Trash2, X } from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import { GENERATED_IMAGES } from '../../data/seedCatalog';
import { makeCategorySlug } from '../../utils/pricing';
import { AppleSwitch } from '../ui/AppleSwitch';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { SelectDropdown } from '../ui/SelectDropdown';
import { ImageUploadControl } from './ImageUploadControl';
import type { Category } from '../../types/commerce';

const CATEGORY_GROUPS = [
  'Fruits & Vegetables',
  'Dairy, Bread & Eggs',
  'Staples, Grains & Oils',
  'Snacks & Beverages',
  'Home & Personal Care',
  'Grocery & Essentials',
];

const CATEGORY_IMAGES = [
  { label: 'Default Category Icon', url: '' },
  { label: 'Fruits & Vegetables', url: GENERATED_IMAGES.fruitsVeg },
  { label: 'Dairy & Bakery', url: GENERATED_IMAGES.dairyBakery },
  { label: 'Staples & Pantry', url: GENERATED_IMAGES.heroStaples },
  { label: 'Spices & Masalas', url: GENERATED_IMAGES.spicesMasalas },
  { label: 'Snacks & Beverages', url: GENERATED_IMAGES.snacksBeverages },
  { label: 'Biscuits & Chocolates', url: GENERATED_IMAGES.biscuitsChocolates },
  { label: 'Beverages & Tea', url: GENERATED_IMAGES.beverages },
  { label: 'Personal Care', url: GENERATED_IMAGES.personalCare },
  { label: 'Cleaning & Laundry', url: GENERATED_IMAGES.cleaningProducts },
  { label: 'Household & Tissue', url: GENERATED_IMAGES.householdTissue },
  { label: 'Baby Care', url: GENERATED_IMAGES.babyCare },
  { label: 'Frozen & Quick Foods', url: GENERATED_IMAGES.frozenFoods },
];

export const AdminCategories: React.FC = () => {
  const { categories, products, upsertCategory, reorderCategory, deleteCategory, showToast } = useStore();
  const [editing, setEditing] = useState<Category | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDeleteCat, setConfirmDeleteCat] = useState<Category | null>(null);
  const [deletingCat, setDeletingCat] = useState(false);

  useEffect(() => {
    if (!editing) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setEditing(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editing]);

  const sorted = [...categories].sort((a, b) => a.sortOrder - b.sortOrder);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing || saving) return;
    setSaving(true);
    try {
      const safeSlug = makeCategorySlug(editing.name, editing.slug, editing.id || `cat-${Date.now().toString(36)}`);
      await upsertCategory({ ...editing, slug: safeSlug });
      setEditing(null);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-neutral-950">Grocery Categories</h1>
          <p className="text-xs text-neutral-500 mt-0.5">
            Create, edit, reorder, or disable storefront aisles
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            const now = new Date().toISOString();
            setEditing({
              id: '',
              name: '',
              slug: '',
              description: '',
              group: 'Grocery & Essentials',
              imageUrl: '',
              accentTint: '#FFF4EC',
              sortOrder: sorted.length + 1,
              active: true,
              createdAt: now,
              updatedAt: now,
            });
          }}
          className="apple-btn-primary inline-flex items-center gap-1.5 rounded-full px-4 py-2.5 text-xs font-semibold min-h-[40px] cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          New Category
        </button>
      </div>

      <div className="apple-surface rounded-2xl divide-y divide-neutral-100 overflow-hidden">
        {sorted.map((cat, idx) => {
          const itemCount = products.filter((p) => p.categoryId === cat.id && !p.archived).length;
          return (
            <div
              key={cat.id}
              className="px-4 sm:px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 transition-colors duration-150 hover:bg-neutral-50/80"
            >
              <div>
                <p className="text-sm font-semibold text-neutral-900">
                  {idx + 1}. {cat.name}
                </p>
                <p className="text-xs text-neutral-500 mt-0.5">
                  {cat.description || cat.slug} · {itemCount} products ·{' '}
                  <span className={cat.active ? 'text-[#16A34A] font-semibold' : 'text-amber-700 font-semibold'}>
                    {cat.active ? 'Visible' : 'Hidden'}
                  </span>
                </p>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  disabled={idx === 0}
                  aria-label={`Move ${cat.name} up`}
                  onClick={() => void reorderCategory(cat.id, 'up')}
                  className="apple-btn p-2 rounded-full text-neutral-600 hover:bg-neutral-100 disabled:opacity-30 cursor-pointer"
                >
                  <ArrowUp className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  disabled={idx === sorted.length - 1}
                  aria-label={`Move ${cat.name} down`}
                  onClick={() => void reorderCategory(cat.id, 'down')}
                  className="apple-btn p-2 rounded-full text-neutral-600 hover:bg-neutral-100 disabled:opacity-30 cursor-pointer"
                >
                  <ArrowDown className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  aria-label={`Edit ${cat.name}`}
                  onClick={() => setEditing(cat)}
                  className="apple-btn p-2 rounded-full text-neutral-600 hover:text-[#0C831F] hover:bg-[#F0F9F1] cursor-pointer"
                >
                  <Edit2 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  aria-label={`Delete ${cat.name}`}
                  onClick={() => {
                    if (itemCount > 0) {
                      showToast(
                        `Cannot delete "${cat.name}" while ${itemCount} active product${itemCount === 1 ? '' : 's'} belong to it. Move or archive them first.`
                      );
                      return;
                    }
                    setConfirmDeleteCat(cat);
                  }}
                  className="apple-btn p-2 rounded-full text-neutral-500 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {editing && (
        <div
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-center justify-center p-4 animate-backdrop-in"
          role="dialog"
          aria-modal="true"
          aria-label="Edit Category"
          onClick={(e) => {
            if (e.target === e.currentTarget) setEditing(null);
          }}
        >
          <form
            onSubmit={handleSave}
            className="apple-modal-panel rounded-3xl max-w-md w-full p-6 space-y-4 text-xs animate-modal-in"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold tracking-tight text-neutral-950">
                {editing.id ? 'Edit Category' : 'Add Category'}
              </h2>
              <button
                type="button"
                aria-label="Close category dialog"
                onClick={() => setEditing(null)}
                className="apple-btn w-8 h-8 rounded-full bg-neutral-100/90 text-neutral-600 hover:bg-neutral-200/80 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block font-semibold text-neutral-700 mb-1.5">Category Name *</label>
              <input
                type="text"
                required
                value={editing.name}
                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                className="apple-input w-full rounded-xl px-3.5 py-2.5 text-sm"
              />
            </div>
            <div>
              <label className="block font-semibold text-neutral-700 mb-1.5">
                URL Slug (ASCII — Marathi names auto-slug safely)
              </label>
              <input
                type="text"
                value={editing.slug}
                onChange={(e) => setEditing({ ...editing, slug: e.target.value })}
                placeholder={makeCategorySlug(editing.name || 'category')}
                className="apple-input w-full rounded-xl px-3.5 py-2 font-mono-num text-xs"
              />
            </div>
            <div className="space-y-3">
              <div>
                <label className="block font-semibold text-neutral-700 mb-1.5">Storefront Group</label>
                <SelectDropdown
                  value={editing.group || 'Grocery & Essentials'}
                  onChange={(val) => setEditing({ ...editing, group: val })}
                  ariaLabel="Storefront aisle group"
                  className="w-full"
                  options={CATEGORY_GROUPS.map((g) => ({ value: g, label: g }))}
                />
              </div>
              <ImageUploadControl
                label="Aisle Image"
                value={editing.imageUrl || ''}
                onChange={(val) => setEditing({ ...editing, imageUrl: val })}
                folder="categories"
                presets={CATEGORY_IMAGES}
                maxDimension={600}
                targetMaxBytes={90 * 1024}
              />
            </div>
            <div>
              <label className="block font-semibold text-neutral-700 mb-1.5">Description</label>
              <input
                type="text"
                value={editing.description}
                onChange={(e) => setEditing({ ...editing, description: e.target.value })}
                className="apple-input w-full rounded-xl px-3.5 py-2.5 text-sm"
              />
            </div>
            <div className="rounded-2xl bg-[#F8FAFC] border border-[#EAECEF] px-4 py-3">
              <AppleSwitch
                checked={editing.active}
                onChange={(checked) => setEditing({ ...editing, active: checked })}
                label="Visible on storefront"
                description="Show this grocery aisle in customer navigation"
                accent="green"
                size="sm"
                labelPosition="left"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => setEditing(null)}
                className="apple-btn-secondary rounded-full px-4 py-2 font-semibold cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="apple-btn-primary inline-flex items-center gap-1.5 rounded-full px-5 py-2 font-semibold cursor-pointer disabled:opacity-60"
              >
                {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {saving ? 'Saving...' : 'Save Category'}
              </button>
            </div>
          </form>
        </div>
      )}
      <ConfirmDialog
        open={Boolean(confirmDeleteCat)}
        title={`Delete category "${confirmDeleteCat?.name}"?`}
        description="This removes the empty aisle from your storefront navigation permanently."
        confirmLabel="Delete Category"
        cancelLabel="Cancel"
        tone="danger"
        busy={deletingCat}
        onCancel={() => setConfirmDeleteCat(null)}
        onConfirm={async () => {
          if (!confirmDeleteCat) return;
          setDeletingCat(true);
          try {
            await deleteCategory(confirmDeleteCat.id);
            setConfirmDeleteCat(null);
          } finally {
            setDeletingCat(false);
          }
        }}
      />
    </div>
  );
};
