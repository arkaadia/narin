import { Suspense, lazy } from 'react';
import { StoreProvider, useStore } from './context/StoreContext.tsx';
import { CartDrawer } from './components/CartDrawer.tsx';
import { Footer } from './components/Footer.tsx';
import { HomePage } from './components/HomePage.tsx';
import { Navbar } from './components/Navbar.tsx';

const AccountPage = lazy(() =>
  import('./components/AccountPage.tsx').then((m) => ({ default: m.AccountPage })),
);
const AdminDashboard = lazy(() =>
  import('./components/AdminDashboard.tsx').then((m) => ({ default: m.AdminDashboard })),
);
const CatalogPage = lazy(() =>
  import('./components/CatalogPage.tsx').then((m) => ({ default: m.CatalogPage })),
);
const CheckoutPage = lazy(() =>
  import('./components/CheckoutPage.tsx').then((m) => ({ default: m.CheckoutPage })),
);
const CmsPageView = lazy(() =>
  import('./components/CmsPageView.tsx').then((m) => ({ default: m.CmsPageView })),
);
const OrderTrackingPage = lazy(() =>
  import('./components/OrderTrackingPage.tsx').then((m) => ({ default: m.OrderTrackingPage })),
);
const ProductDetailPage = lazy(() =>
  import('./components/ProductDetailPage.tsx').then((m) => ({ default: m.ProductDetailPage })),
);
const VirtualTryOnStudio = lazy(() =>
  import('./components/VirtualTryOnStudio.tsx').then((m) => ({ default: m.VirtualTryOnStudio })),
);

function StorefrontShell() {
  const { route, loading, toast } = useStore();

  return (
    <div className="min-h-[100dvh] flex flex-col bg-[#FAF7F2] text-[#292524] overflow-x-clip">
      <Navbar />

      <div className="flex-1">
        {loading ? (
          <div className="max-w-7xl mx-auto px-4 py-20 text-center text-sm text-[#78716C]">
            در حال آماده‌سازی فروشگاه لباس زیر زنانه نارین...
          </div>
        ) : (
          <Suspense
            fallback={
              <div className="max-w-7xl mx-auto px-4 py-20 text-center text-sm text-[#78716C]">
                در حال بارگذاری بخش...
              </div>
            }
          >
            {route.view === 'home' ? (
              <HomePage />
            ) : route.view === 'catalog' ? (
              <CatalogPage
                initialCategorySlug={route.categorySlug}
                initialSearch={route.searchQuery}
                initialDiscounted={route.onlyDiscounted}
              />
            ) : route.view === 'product' ? (
              <ProductDetailPage slug={route.slug} />
            ) : route.view === 'tryon' ? (
              <VirtualTryOnStudio
                initialProductId={route.productId}
                initialVariantId={route.variantId}
              />
            ) : route.view === 'checkout' ? (
              <CheckoutPage />
            ) : route.view === 'account' ? (
              <AccountPage />
            ) : route.view === 'tracking' ? (
              <OrderTrackingPage initialOrderNumber={route.initialOrderNumber} />
            ) : route.view === 'cms' ? (
              <CmsPageView slug={route.slug} />
            ) : (
              <AdminDashboard />
            )}
          </Suspense>
        )}
      </div>

      <Footer />
      <CartDrawer />

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 lg:bottom-5 left-3 right-3 sm:left-5 sm:right-auto sm:max-w-sm z-50 bg-[#292524] text-[#FAF7F2] text-xs px-4 py-3 rounded-xl shadow-lg border border-[#3F3A38]"
        >
          {toast}
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <StoreProvider>
      <StorefrontShell />
    </StoreProvider>
  );
}
