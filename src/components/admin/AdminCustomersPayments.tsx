import React, { useEffect, useMemo, useState } from 'react';
import { Check, ExternalLink, MapPin, Search, X } from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import { formatINR } from '../../utils/pricing';
import {
  buildGoogleMapsDirectionsUrl,
  formatDistanceLabel,
  getAddressCoords,
  getAddressDistanceKm,
  getLocationSourceBadge,
  getStoreCoords,
} from '../../utils/location';
import { PaginationBar } from '../ui/PaginationBar';
import { SelectDropdown } from '../ui/SelectDropdown';
import type { AdminPaymentSummary, CustomerRecord, Order, PaymentRecord } from '../../types/commerce';

export const AdminCustomers: React.FC = () => {
  const {
    customers,
    orders,
    storeSettings,
    dbCounts,
    syncVersions,
    fetchAdminCustomersPage,
    fetchCustomerOrdersByPhone,
  } = useStore();
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [serverPage, setServerPage] = useState<{
    items: CustomerRecord[];
    total: number;
    totalPages: number;
  } | null>(null);
  const [loadingPage, setLoadingPage] = useState(false);

  const [selected, setSelected] = useState<CustomerRecord | null>(null);
  const [selectedOrders, setSelectedOrders] = useState<Order[] | null>(null);
  const [loadingOrders, setLoadingOrders] = useState(false);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedSearch(search.trim());
      setPage(1);
    }, 220);
    return () => window.clearTimeout(t);
  }, [search]);

  useEffect(() => {
    let active = true;
    setLoadingPage(true);
    void fetchAdminCustomersPage({ search: debouncedSearch, page, limit: 30 })
      .then((res) => {
        if (!active) return;
        setServerPage({
          items: res.items,
          total: res.total,
          totalPages: res.totalPages,
        });
      })
      .catch(() => {
        if (active) setServerPage(null);
      })
      .finally(() => {
        if (active) setLoadingPage(false);
      });
    return () => {
      active = false;
    };
  }, [fetchAdminCustomersPage, debouncedSearch, page, syncVersions.ordersVersion]);

  useEffect(() => {
    if (!selected) {
      setSelectedOrders(null);
      return;
    }
    let active = true;
    setLoadingOrders(true);
    void fetchCustomerOrdersByPhone(selected.phone)
      .then((list) => {
        if (active) setSelectedOrders(list);
      })
      .catch(() => {
        if (active) setSelectedOrders(null);
      })
      .finally(() => {
        if (active) setLoadingOrders(false);
      });
    return () => {
      active = false;
    };
  }, [selected, fetchCustomerOrdersByPhone]);

  const localFiltered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.phone.includes(q) ||
        (c.email || '').toLowerCase().includes(q)
    );
  }, [customers, search]);

  const filtered = serverPage ? serverPage.items : localFiltered.slice((page - 1) * 30, page * 30);
  const totalCustomersCount = serverPage ? serverPage.total : localFiltered.length;
  const totalPages = serverPage
    ? serverPage.totalPages
    : Math.max(1, Math.ceil(localFiltered.length / 30));

  const customerOrders = useMemo(() => {
    if (!selected) return [];
    if (selectedOrders) return selectedOrders;
    return orders.filter((o) => o.customerPhone === selected.phone);
  }, [orders, selected, selectedOrders]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold text-neutral-950 tracking-tight">Customers</h1>
          <p className="text-xs text-neutral-500 mt-0.5">
            {Math.max(dbCounts.totalCustomers, totalCustomersCount)} neighbourhood shoppers &middot; Linked by verified mobile number
          </p>
        </div>
        <div className="relative w-full sm:w-auto">
          <Search className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name or mobile..."
            aria-label="Search customers"
            className="apple-input bg-white rounded-2xl pl-10 pr-3.5 py-2 text-xs sm:text-sm w-full sm:w-auto sm:min-w-[230px] min-h-[40px]"
          />
        </div>
      </div>

      <div className="apple-surface rounded-2xl overflow-hidden p-2 sm:p-0">
        <div
          tabIndex={0}
          role="region"
          aria-label="Customers directory table"
          className="responsive-table-region"
        >
          <table
            className="responsive-table text-xs"
            style={
              {
                '--col-2': '"Mobile"',
                '--col-3': '"Area / PIN"',
                '--col-4': '"Orders"',
                '--col-5': '"Total Value"',
                '--col-6': '"Last Order"',
                '--col-7': '"History"',
              } as React.CSSProperties
            }
          >
            <caption className="sr-only">Store customers directory</caption>
            <thead className="bg-neutral-50/95 border-b border-black/[0.06] text-neutral-500">
              <tr>
                <th scope="col" className="px-5 py-3 font-semibold">Customer</th>
                <th scope="col" className="px-4 py-3 font-semibold">Mobile</th>
                <th scope="col" className="px-4 py-3 font-semibold">Area / PIN</th>
                <th scope="col" className="px-4 py-3 font-semibold text-right">Orders</th>
                <th scope="col" className="px-4 py-3 font-semibold text-right">Total Value</th>
                <th scope="col" className="px-4 py-3 font-semibold">Last Order</th>
                <th scope="col" className="px-5 py-3 font-semibold text-right">History</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {filtered.map((c) => (
                <tr key={c.id} className="hover:bg-neutral-50/90 transition-colors">
                  <th scope="row" className="px-5 py-3 font-normal">
                    <p className="font-semibold text-neutral-900">{c.name}</p>
                    {c.email && <p className="text-[11px] text-neutral-500">{c.email}</p>}
                  </th>
                  <td className="px-4 py-3 font-mono-num text-neutral-700">+91 {c.phone}</td>
                  <td className="px-4 py-3 text-neutral-600">
                    {c.addresses[0]
                      ? `${c.addresses[0].area}, ${c.addresses[0].pincode}`
                      : '—'}
                  </td>
                  <td className="px-4 py-3 text-right font-mono-num font-semibold">{c.totalOrders}</td>
                  <td className="px-4 py-3 text-right font-mono-num font-bold text-neutral-950">
                    {formatINR(c.totalSpent)}
                  </td>
                  <td className="px-4 py-3 text-neutral-500">
                    {c.lastOrderAt
                      ? new Date(c.lastOrderAt).toLocaleDateString('en-IN')
                      : '—'}
                  </td>
                  <td className="px-5 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => setSelected(c)}
                      className="apple-btn-secondary rounded-full px-3.5 py-1.5 text-[11px] font-bold hover:border-[#0C831F]/35 hover:text-[#0A6B19] hover:bg-[#F0F9F1] cursor-pointer"
                    >
                      View Details
                    </button>
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr className="empty-row">
                  <td colSpan={7} className="empty-cell px-5 py-10 text-center text-xs text-neutral-500">
                    No customers matched your search query.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <PaginationBar
          page={page}
          totalPages={totalPages}
          totalItems={totalCustomersCount}
          itemLabel="customers"
          disabled={loadingPage}
          onPageChange={setPage}
        />
      </div>

      {selected && (
        <div
          onClick={() => setSelected(null)}
          className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4 animate-backdrop-in"
          role="dialog"
          aria-modal="true"
          aria-label={selected.name}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="apple-modal-panel rounded-3xl max-w-lg w-full p-6 space-y-4 max-h-[85vh] overflow-y-auto animate-modal-in"
          >
            <div className="flex items-start justify-between">
              <div>
                <h2 className="text-base font-extrabold text-neutral-950">{selected.name}</h2>
                <p className="text-xs text-neutral-500 font-mono-num mt-0.5">
                  +91 {selected.phone} · {selected.totalOrders} orders · {formatINR(selected.totalSpent)}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close customer details"
                onClick={() => setSelected(null)}
                className="apple-btn p-2 text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 rounded-full cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="text-xs space-y-2">
              <h3 className="font-extrabold text-neutral-800">Saved Addresses</h3>
              {selected.addresses.map((a, idx) => {
                const hasPin = Boolean(getAddressCoords(a));
                const distKm = getAddressDistanceKm(a, storeSettings);
                return (
                  <div
                    key={idx}
                    className="rounded-2xl bg-neutral-100/70 border border-black/[0.04] p-3 text-neutral-700 space-y-1.5"
                  >
                    <p>
                      {a.houseFlat}, {a.street}, {a.area}, {a.city} - {a.pincode}
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
                      {hasPin ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#F0F9F1] border border-[#0C831F]/25 px-2 py-0.5 text-[#0C831F]">
                          <MapPin className="w-3 h-3" />
                          {distKm !== null ? `~${formatDistanceLabel(distKm)} · ` : ''}
                          {getLocationSourceBadge(a.locationSource)}
                        </span>
                      ) : (
                        <span className="rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-amber-800">
                          No map pin
                        </span>
                      )}
                      <a
                        href={buildGoogleMapsDirectionsUrl(a, getStoreCoords(storeSettings))}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-full bg-white border border-[#DCE1EA] px-2 py-0.5 text-neutral-800 hover:border-[#0C831F] hover:text-[#0C831F]"
                      >
                        <span>{hasPin ? 'Route' : 'Maps'}</span>
                        <ExternalLink className="w-2.5 h-2.5" />
                      </a>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="text-xs space-y-2">
              <h3 className="font-extrabold text-neutral-800">
                Purchase History ({customerOrders.length})
                {loadingOrders && <span className="ml-2 text-neutral-400 font-medium">Loading...</span>}
              </h3>
              <div className="divide-y divide-neutral-100 border border-black/[0.06] rounded-2xl overflow-hidden">
                {customerOrders.map((o) => (
                  <div key={o.id} className="p-3.5 flex items-center justify-between hover:bg-neutral-50/70 transition-colors">
                    <div>
                      <p className="font-mono-num font-bold text-neutral-900">
                        #{o.orderNumber} · {o.status}
                      </p>
                      <p className="text-neutral-500 mt-0.5">
                        {new Date(o.createdAt).toLocaleDateString('en-IN')} · {o.itemsSnapshot.length} items
                      </p>
                    </div>
                    <span className="font-mono-num font-extrabold text-neutral-950">
                      {formatINR(o.grandTotal)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export const AdminPayments: React.FC = () => {
  const {
    payments,
    refunds,
    syncVersions,
    fetchAdminPaymentsPage,
    togglePaymentReconciled,
    verifyUpiPayment,
  } = useStore();
  const [methodFilter, setMethodFilter] = useState<'all' | 'UPI' | 'UPI_QR' | 'COD'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'success' | 'pending' | 'failed' | 'refunded'>('all');
  const [page, setPage] = useState(1);
  const [serverPage, setServerPage] = useState<{
    items: PaymentRecord[];
    total: number;
    totalPages: number;
    summary: AdminPaymentSummary;
  } | null>(null);
  const [loadingPage, setLoadingPage] = useState(false);

  useEffect(() => {
    setPage(1);
  }, [methodFilter, statusFilter]);

  useEffect(() => {
    let active = true;
    setLoadingPage(true);
    void fetchAdminPaymentsPage({
      method: methodFilter,
      status: statusFilter,
      page,
      limit: 30,
    })
      .then((res) => {
        if (!active) return;
        setServerPage({
          items: res.items,
          total: res.total,
          totalPages: res.totalPages,
          summary: res.summary,
        });
      })
      .catch(() => {
        if (active) setServerPage(null);
      })
      .finally(() => {
        if (active) setLoadingPage(false);
      });
    return () => {
      active = false;
    };
  }, [fetchAdminPaymentsPage, methodFilter, statusFilter, page, syncVersions.ordersVersion]);

  const localFiltered = useMemo(() => {
    return payments.filter((p) => {
      if (methodFilter !== 'all' && p.method !== methodFilter) return false;
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      return true;
    });
  }, [payments, methodFilter, statusFilter]);

  const filtered = serverPage ? serverPage.items : localFiltered.slice((page - 1) * 30, page * 30);
  const totalPaymentsCount = serverPage ? serverPage.total : localFiltered.length;
  const totalPages = serverPage
    ? serverPage.totalPages
    : Math.max(1, Math.ceil(localFiltered.length / 30));

  const totals = useMemo(() => {
    if (serverPage?.summary) {
      return {
        upi: serverPage.summary.verifiedUpiAmount,
        cod: serverPage.summary.codAmount,
        refunded: serverPage.summary.refundedAmount,
      };
    }
    const upi = payments
      .filter((p) => (p.method === 'UPI' || p.method === 'UPI_QR') && p.status === 'success')
      .reduce((s, p) => s + p.amount, 0);
    const cod = payments.filter((p) => p.method === 'COD').reduce((s, p) => s + p.amount, 0);
    const refunded = refunds.reduce((s, r) => s + r.amount, 0);
    return { upi, cod, refunded };
  }, [serverPage, payments, refunds]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-extrabold text-neutral-950 tracking-tight">Payments &amp; Reconciliation</h1>
        <p className="text-xs text-neutral-500 mt-0.5">
          Track verified UPI, UPI QR, COD collections, transaction references, and processed refunds
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <div className="apple-surface rounded-2xl p-4">
          <p className="text-xs font-medium text-neutral-500">Verified UPI / QR Receipts</p>
          <p className="mt-1.5 text-2xl font-extrabold text-[#16A34A] tabular-nums">{formatINR(totals.upi)}</p>
        </div>
        <div className="apple-surface rounded-2xl p-4">
          <p className="text-xs font-medium text-neutral-500">Cash on Delivery Ledger</p>
          <p className="mt-1.5 text-2xl font-extrabold text-neutral-950 tabular-nums">{formatINR(totals.cod)}</p>
        </div>
        <div className="apple-surface rounded-2xl p-4">
          <p className="text-xs font-medium text-neutral-500">Processed Refunds</p>
          <p className="mt-1.5 text-2xl font-extrabold text-[#B45309] tabular-nums">{formatINR(totals.refunded)}</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 text-xs">
        <SelectDropdown
          value={methodFilter}
          onChange={(val) => setMethodFilter(val)}
          ariaLabel="Filter by payment method"
          surface="white"
          className="w-full sm:w-auto sm:min-w-[175px]"
          options={[
            { value: 'all', label: 'All Methods' },
            { value: 'UPI', label: 'UPI' },
            { value: 'UPI_QR', label: 'UPI QR' },
            { value: 'COD', label: 'Cash on Delivery' },
          ]}
        />
        <SelectDropdown
          value={statusFilter}
          onChange={(val) => setStatusFilter(val)}
          ariaLabel="Filter by payment status"
          surface="white"
          className="w-full sm:w-auto sm:min-w-[165px]"
          options={[
            { value: 'all', label: 'All Statuses' },
            { value: 'success', label: 'Successful' },
            { value: 'pending', label: 'Pending' },
            { value: 'failed', label: 'Failed' },
            { value: 'refunded', label: 'Refunded' },
          ]}
        />
      </div>

      <div className="apple-surface rounded-2xl overflow-hidden p-2 sm:p-0">
        <div
          tabIndex={0}
          role="region"
          aria-label="Payments reconciliation table"
          className="responsive-table-region"
        >
          <table
            className="responsive-table text-xs"
            style={
              {
                '--col-2': '"Customer"',
                '--col-3': '"Method"',
                '--col-4': '"Ref"',
                '--col-5': '"Status"',
                '--col-6': '"Amount"',
                '--col-7': '"Reconcile"',
              } as React.CSSProperties
            }
          >
            <caption className="sr-only">Payment records and settlement status</caption>
            <thead className="bg-neutral-50/95 border-b border-black/[0.06] text-neutral-500">
              <tr>
                <th scope="col" className="px-5 py-3 font-semibold">Order</th>
                <th scope="col" className="px-4 py-3 font-semibold">Customer</th>
                <th scope="col" className="px-4 py-3 font-semibold">Method</th>
                <th scope="col" className="px-4 py-3 font-semibold">Transaction Ref</th>
                <th scope="col" className="px-4 py-3 font-semibold">Status</th>
                <th scope="col" className="px-4 py-3 font-semibold text-right">Amount</th>
                <th scope="col" className="px-5 py-3 font-semibold text-right">Reconcile</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {filtered.map((p) => (
                <tr key={p.id} className="hover:bg-neutral-50/90 transition-colors">
                  <th scope="row" className="px-5 py-3 font-mono-num font-bold text-neutral-900">
                    #{p.orderNumber}
                  </th>
                  <td className="px-4 py-3 text-neutral-700 font-medium">{p.customerName}</td>
                  <td className="px-4 py-3 text-neutral-600">
                    {p.method.replace('_', ' ')}
                    {p.isDemoMode ? ' (Demo)' : ''}
                  </td>
                  <td className="px-4 py-3 font-mono-num text-neutral-500">
                    {p.transactionRef || 'Awaiting collection'}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`font-bold capitalize ${
                        p.status === 'success'
                          ? 'text-[#15803D]'
                          : p.status === 'failed'
                            ? 'text-red-700'
                            : 'text-[#B45309]'
                      }`}
                    >
                      {p.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right font-mono-num font-bold">{formatINR(p.amount)}</td>
                  <td className="px-5 py-3 text-right">
                    <div className="inline-flex flex-wrap justify-end items-center gap-1.5">
                      {p.status === 'pending' && (p.method === 'UPI' || p.method === 'UPI_QR') && (
                        <>
                          <button
                            type="button"
                            onClick={() => void verifyUpiPayment(p.orderId, 'approve')}
                            className="apple-btn-primary rounded-full px-3 py-1.5 text-[11px] font-bold cursor-pointer"
                          >
                            Approve UTR
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void verifyUpiPayment(
                                p.orderId,
                                'reject',
                                'UTR reference not credited in store bank statement'
                              )
                            }
                            className="apple-btn rounded-full border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11px] font-bold text-red-700 cursor-pointer"
                          >
                            Reject
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => void togglePaymentReconciled(p.id)}
                        className={`apple-btn inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-[11px] font-bold cursor-pointer ${
                          p.reconciled
                            ? 'bg-emerald-50 text-[#15803D] border border-emerald-200/80'
                            : 'bg-white text-neutral-600 border border-[#EAECEF] hover:border-[#0C831F]/35 hover:text-[#0A6B19]'
                        }`}
                      >
                        {p.reconciled && <Check className="w-3 h-3" />}
                        {p.reconciled ? 'Reconciled' : 'Mark Settled'}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr className="empty-row">
                  <td colSpan={7} className="empty-cell px-5 py-10 text-center text-xs text-neutral-500">
                    No payment transactions matched the selected filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <PaginationBar
          page={page}
          totalPages={totalPages}
          totalItems={totalPaymentsCount}
          itemLabel="payments"
          disabled={loadingPage}
          onPageChange={setPage}
        />
      </div>

      {refunds.length > 0 && (
        <div className="apple-surface rounded-2xl p-5 space-y-2">
          <h2 className="text-sm font-extrabold text-neutral-950">Refund Ledger</h2>
          <div className="divide-y divide-neutral-100 text-xs">
            {refunds.map((r) => (
              <div key={r.id} className="py-2.5 flex items-center justify-between">
                <div>
                  <p className="font-mono-num font-semibold text-neutral-900">
                    {r.orderNumber} · {r.id}
                  </p>
                  <p className="text-neutral-500">{r.reason}</p>
                </div>
                <span className="font-mono-num font-bold text-[#0C831F]">
                  -{formatINR(r.amount)} ({r.status})
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
