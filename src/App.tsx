/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Suspense, lazy, useEffect, useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { StoreProvider } from './context/StoreContext';
import { CustomerShell } from './components/customer/CustomerShell';

const AdminShell = lazy(() =>
  import('./components/admin/AdminShell').then((m) => ({ default: m.AdminShell }))
);
const DeliveryShell = lazy(() =>
  import('./components/delivery/DeliveryShell').then((m) => ({ default: m.DeliveryShell }))
);

function getInitialInterface(): 'customer' | 'admin' | 'rider' {
  if (typeof window === 'undefined') return 'customer';
  const path = window.location.pathname.toLowerCase();
  const params = new URLSearchParams(window.location.search);
  if (path.startsWith('/rider') || params.get('view') === 'rider') {
    return 'rider';
  }
  if (path.startsWith('/delivery') || params.get('view') === 'delivery') {
    window.history.replaceState({}, '', '/rider');
    return 'rider';
  }
  if (path.startsWith('/admin') || params.get('view') === 'admin') {
    return 'admin';
  }
  return 'customer';
}

export default function App() {
  const [activeInterface, setActiveInterface] = useState<'customer' | 'admin' | 'rider'>(
    getInitialInterface
  );

  useEffect(() => {
    const onPopState = () => setActiveInterface(getInitialInterface());
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const switchMode = (mode: 'customer' | 'admin' | 'rider') => {
    setActiveInterface(mode);
    const nextUrl = mode === 'admin' ? '/admin' : mode === 'rider' ? '/rider' : '/';
    window.history.pushState({}, '', nextUrl);
    window.scrollTo({ top: 0 });
  };

  return (
    <ErrorBoundary>
      <StoreProvider>
        {activeInterface === 'rider' ? (
          <Suspense
            fallback={
              <div className="min-h-dvh flex items-center justify-center bg-[#F4F6FB] text-sm font-bold text-neutral-600">
                Loading Delivery Partner Portal...
              </div>
            }
          >
            <DeliveryShell onSwitchToStorefront={() => switchMode('customer')} />
          </Suspense>
        ) : activeInterface === 'admin' ? (
          <Suspense
            fallback={
              <div className="min-h-dvh flex items-center justify-center bg-[#F4F6FB] text-sm font-bold text-neutral-600">
                Loading Store Owner Workspace...
              </div>
            }
          >
            <AdminShell onSwitchToStorefront={() => switchMode('customer')} />
          </Suspense>
        ) : (
          <CustomerShell
            onOpenAdmin={() => switchMode('admin')}
            onOpenRider={() => switchMode('rider')}
          />
        )}
      </StoreProvider>
    </ErrorBoundary>
  );
}
