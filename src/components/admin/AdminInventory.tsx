import React, { useMemo, useState } from 'react';
import { ArrowDownUp, Loader2 } from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import { formatINR } from '../../utils/pricing';
import { AppleSwitch } from '../ui/AppleSwitch';
import { SelectDropdown } from '../ui/SelectDropdown';
import type { InventoryMovementType } from '../../types/commerce';

export const AdminInventory: React.FC = () => {
  const { products, movements, restockDemandCounts, adjustInventory } = useStore();
  const [filterLowOnly, setFilterLowOnly] = useState(false);
  const [selectedProdId, setSelectedProdId] = useState(products[0]?.id || '');
  const [selectedVariantId, setSelectedVariantId] = useState(products[0]?.variants?.[0]?.id || '');
  const [moveType, setMoveType] = useState<InventoryMovementType>('stock_in');
  const [qty, setQty] = useState(10);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  const activeProducts = useMemo(() => products.filter((p) => !p.archived), [products]);
  const selectedProduct = useMemo(
    () => activeProducts.find((p) => p.id === selectedProdId) || activeProducts[0],
    [activeProducts, selectedProdId]
  );
  const activeVariantId =
    selectedProduct?.variants?.find((v) => v.id === selectedVariantId)?.id ||
    selectedProduct?.variants?.[0]?.id ||
    '';

  const lowStockList = useMemo(
    () => activeProducts.filter((p) => p.stockQty <= p.minStockThreshold),
    [activeProducts]
  );

  const valuation = useMemo(() => {
    let costValue = 0;
    let retailValue = 0;
    let totalUnits = 0;
    for (const p of activeProducts) {
      if (p.variants && p.variants.length > 0) {
        for (const v of p.variants) {
          const qty = Math.max(0, v.stockQty || 0);
          totalUnits += qty;
          retailValue += qty * (v.sellingPrice || p.sellingPrice);
          const estUnitCost =
            p.sellingPrice > 0
              ? ((v.sellingPrice || p.sellingPrice) / p.sellingPrice) * p.purchasePrice
              : p.purchasePrice;
          costValue += qty * estUnitCost;
        }
      } else {
        const qty = Math.max(0, p.stockQty || 0);
        totalUnits += qty;
        retailValue += qty * p.sellingPrice;
        costValue += qty * p.purchasePrice;
      }
    }
    return { costValue, retailValue, totalUnits };
  }, [activeProducts]);

  const displayed = filterLowOnly ? lowStockList : activeProducts;

  const handleAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetProductId = selectedProduct?.id || selectedProdId;
    if (!targetProductId || qty <= 0 || saving) return;
    setSaving(true);
    try {
      await adjustInventory({
        productId: targetProductId,
        variantId: activeVariantId || undefined,
        type: moveType,
        quantity: qty,
        reason: reason || `Manual ${moveType.replace('_', ' ')}`,
      });
      setReason('');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-extrabold text-neutral-950 tracking-tight">Inventory &amp; Stock Ledger</h1>
        <p className="text-xs text-neutral-500 mt-0.5">
          Real-time valuation, stock-in/out entries, damaged/expired write-offs, and automatic order deductions
        </p>
      </div>

      {/* Valuation Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        {[
          { label: 'Inventory Cost Valuation', value: formatINR(valuation.costValue), sub: 'Based on purchase price' },
          { label: 'Retail Stock Value', value: formatINR(valuation.retailValue), sub: `${valuation.totalUnits} total units` },
          { label: 'Low-Stock Alerts', value: String(lowStockList.length), sub: 'At or below threshold' },
          { label: 'Stock Movements', value: String(movements.length), sub: 'Immutable audit entries' },
        ].map((card) => (
          <div key={card.label} className="apple-surface rounded-2xl p-4">
            <p className="text-xs font-medium text-neutral-500">{card.label}</p>
            <p className="mt-1.5 text-2xl font-extrabold text-neutral-950 tabular-nums">{card.value}</p>
            <p className="mt-1 text-[11px] text-neutral-500">{card.sub}</p>
          </div>
        ))}
      </div>

      {/* Stock Adjustment Form */}
      <form
        onSubmit={handleAdjust}
        className="apple-surface rounded-2xl p-5 space-y-4"
      >
        <div className="flex items-center gap-2">
          <ArrowDownUp className="w-4 h-4 text-[#0C831F]" />
          <h2 className="text-sm font-extrabold text-neutral-950">Record Stock Movement</h2>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
          <SelectDropdown
            value={selectedProdId}
            onChange={(val) => {
              setSelectedProdId(val);
              const nextProd = activeProducts.find((p) => p.id === val);
              setSelectedVariantId(nextProd?.variants?.[0]?.id || '');
            }}
            ariaLabel="Select product to adjust"
            searchable
            searchPlaceholder="Search product or SKU..."
            className="lg:col-span-2 w-full min-h-[42px]"
            options={activeProducts.map((p) => ({
              value: p.id,
              label: p.name,
              secondary: `${p.stockQty} in stock`,
              description: `${p.brand} · ${p.sku}`,
            }))}
          />
          {selectedProduct && selectedProduct.variants && selectedProduct.variants.length > 1 && (
            <SelectDropdown
              value={activeVariantId}
              onChange={(val) => setSelectedVariantId(val)}
              ariaLabel="Select pack variant to adjust"
              className="w-full min-h-[42px]"
              options={selectedProduct.variants.map((v) => ({
                value: v.id,
                label: `${v.label} (${v.stockQty})`,
              }))}
            />
          )}
          <SelectDropdown
            value={moveType}
            onChange={(val) => setMoveType(val)}
            ariaLabel="Movement type"
            className="w-full min-h-[42px]"
            options={[
              { value: 'stock_in', label: 'Stock In (+)' },
              { value: 'stock_out', label: 'Stock Out (-)' },
              { value: 'damaged', label: 'Damaged Stock (-)' },
              { value: 'expired', label: 'Expired Stock (-)' },
              { value: 'adjustment', label: 'Audit Adjustment (-)' },
            ]}
          />
          <input
            type="number"
            min={1}
            required
            value={qty}
            onChange={(e) => setQty(Number(e.target.value))}
            aria-label="Adjustment quantity"
            className="apple-input rounded-xl px-3.5 py-2 text-sm font-mono-num min-h-[42px]"
          />
          <button
            type="submit"
            disabled={saving}
            className="apple-btn-primary inline-flex items-center justify-center gap-1.5 rounded-full px-4 py-2 text-xs font-bold min-h-[42px] cursor-pointer disabled:opacity-60"
          >
            {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {saving ? 'Updating...' : 'Apply Update'}
          </button>
        </div>
        <input
          type="text"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Reason / supplier invoice note (e.g. Morning wholesale replenishment)"
          className="apple-input w-full rounded-xl px-3.5 py-2 text-xs min-h-[40px]"
        />
      </form>

      {/* Current Stock Table */}
      <div className="apple-surface rounded-2xl overflow-hidden p-2 sm:p-0">
        <div className="px-3 sm:px-5 py-3.5 border-b border-black/[0.06] flex flex-wrap items-center justify-between gap-3">
          <h2 id="stock-levels-heading" className="text-sm font-extrabold text-neutral-950">Current Stock Levels</h2>
          <AppleSwitch
            checked={filterLowOnly}
            onChange={setFilterLowOnly}
            label={`Low-stock alerts only (${lowStockList.length})`}
            size="sm"
          />
        </div>
        <div
          tabIndex={0}
          role="region"
          aria-labelledby="stock-levels-heading"
          className="responsive-table-region"
        >
          <table
            className="responsive-table text-xs"
            style={
              {
                '--col-2': '"Current"',
                '--col-3': '"Threshold"',
                '--col-4': '"Unit Cost"',
                '--col-5': '"Valuation"',
                '--col-6': '"Health"',
              } as React.CSSProperties
            }
          >
            <caption className="sr-only">Current product inventory stock levels</caption>
            <thead className="bg-neutral-50/95 border-b border-black/[0.06] text-neutral-500">
              <tr>
                <th scope="col" className="px-5 py-3 font-semibold">Product</th>
                <th scope="col" className="px-4 py-3 font-semibold text-right">Current</th>
                <th scope="col" className="px-4 py-3 font-semibold text-right">Threshold</th>
                <th scope="col" className="px-4 py-3 font-semibold text-right">Unit Cost</th>
                <th scope="col" className="px-4 py-3 font-semibold text-right">Valuation</th>
                <th scope="col" className="px-5 py-3 font-semibold">Health</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {displayed.map((p) => {
                const isLow = p.stockQty <= p.minStockThreshold;
                return (
                  <tr key={p.id} className="hover:bg-neutral-50/90 transition-colors">
                    <th scope="row" className="px-5 py-3 font-semibold text-neutral-900">
                      {p.name}{' '}
                      <span className="text-neutral-400 font-mono-num font-normal">({p.sku})</span>
                      {(restockDemandCounts[p.id] || 0) > 0 && (
                        <span className="ml-2 inline-flex items-center rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                          🔔 {restockDemandCounts[p.id]} shopper{restockDemandCounts[p.id] === 1 ? '' : 's'} waiting
                        </span>
                      )}
                    </th>
                    <td className="px-4 py-3 text-right font-mono-num font-bold">{p.stockQty}</td>
                    <td className="px-4 py-3 text-right font-mono-num text-neutral-500">
                      {p.minStockThreshold}
                    </td>
                    <td className="px-4 py-3 text-right font-mono-num text-neutral-600">
                      {formatINR(p.purchasePrice)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono-num font-semibold text-neutral-900">
                      {formatINR(p.stockQty * p.purchasePrice)}
                    </td>
                    <td className="px-5 py-3">
                      <span
                        className={`font-bold ${
                          p.stockQty === 0
                            ? 'text-red-700'
                            : isLow
                              ? 'text-[#B45309]'
                              : 'text-[#15803D]'
                        }`}
                      >
                        {p.stockQty === 0 ? 'Out of Stock' : isLow ? 'Low Stock' : 'Healthy'}
                      </span>
                    </td>
                  </tr>
                );
              })}
              {displayed.length === 0 && (
                <tr className="empty-row">
                  <td colSpan={6} className="empty-cell px-5 py-10 text-center text-xs text-neutral-500">
                    All active products are comfortably above their minimum stock thresholds.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Stock Movement History */}
      <div className="apple-surface rounded-2xl overflow-hidden p-2 sm:p-0">
        <div className="px-3 sm:px-5 py-3.5 border-b border-black/[0.06]">
          <h2 id="stock-movements-heading" className="text-sm font-extrabold text-neutral-950">Stock Movement History</h2>
        </div>
        <div
          tabIndex={0}
          role="region"
          aria-labelledby="stock-movements-heading"
          className="responsive-table-region"
        >
          <table
            className="responsive-table text-xs"
            style={
              {
                '--col-2': '"Product"',
                '--col-3': '"Type"',
                '--col-4': '"Delta"',
                '--col-5': '"Stock After"',
                '--col-6': '"Reason"',
              } as React.CSSProperties
            }
          >
            <caption className="sr-only">Historical inventory movement ledger</caption>
            <thead className="bg-neutral-50/95 border-b border-black/[0.06] text-neutral-500">
              <tr>
                <th scope="col" className="px-5 py-3 font-semibold">Time</th>
                <th scope="col" className="px-4 py-3 font-semibold">Product</th>
                <th scope="col" className="px-4 py-3 font-semibold">Type</th>
                <th scope="col" className="px-4 py-3 font-semibold text-right">Delta</th>
                <th scope="col" className="px-4 py-3 font-semibold text-right">Stock After</th>
                <th scope="col" className="px-5 py-3 font-semibold">Reason</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {movements.slice(0, 20).map((m) => (
                <tr key={m.id} className="hover:bg-neutral-50/90 transition-colors">
                  <th scope="row" className="px-5 py-3 text-neutral-500 font-medium whitespace-nowrap tabular-nums">
                    {new Date(m.createdAt).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' })}
                  </th>
                  <td className="px-4 py-3 font-semibold text-neutral-900">
                    {m.productName}
                    {m.variantLabel ? (
                      <span className="ml-1 text-[11px] font-normal text-neutral-500">({m.variantLabel})</span>
                    ) : null}
                  </td>
                  <td className="px-4 py-3 capitalize text-neutral-600">{m.type.replace('_', ' ')}</td>
                  <td
                    className={`px-4 py-3 text-right font-mono-num font-bold ${
                      m.quantityDelta >= 0 ? 'text-[#15803D]' : 'text-red-700'
                    }`}
                  >
                    {m.quantityDelta >= 0 ? `+${m.quantityDelta}` : m.quantityDelta}
                  </td>
                  <td className="px-4 py-3 text-right font-mono-num font-semibold">{m.newStock}</td>
                  <td className="px-5 py-3 text-neutral-600">{m.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
