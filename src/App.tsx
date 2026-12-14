import { StoreProvider, useStore } from './context/StoreContext.tsx';
import { AccountPage } from './components/AccountPage.tsx';
import { AdminDashboard } from './components/AdminDashboard.tsx';
import { CartDrawer } from './components/CartDrawer.tsx';
import { CatalogPage } from './components/CatalogPage.tsx';
import { CheckoutPage } from './components/CheckoutPage.tsx';
import { CmsPageView } from './components/CmsPageView.tsx';
import { Footer } from './components/Footer.tsx';
import { HomePage } from './components/HomePage.tsx';
import { Navbar } from './components/Navbar.tsx';
import { OrderTrackingPage } from './components/OrderTrackingPage.tsx';
import { ProductDetailPage } from './components/ProductDetailPage.tsx';
import { VirtualTryOnStudio } from './components/VirtualTryOnStudio.tsx';

function StorefrontShell() {
  const { route, loading, toast } = useStore();

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF7F2] text-[#292524]">
      <Navbar />

      <div className="flex-1">
        {loading ? (
          <div className="max-w-7xl mx-auto px-4 py-20 text-center text-sm text-[#78716C]">
            در حال آماده‌سازی خانه مد نارین...
          </div>
        ) : route.view === 'home' ? (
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
      </div>

      <Footer />
      <CartDrawer />

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 left-5 z-50 bg-[#292524] text-[#FAF7F2] text-xs px-4 py-3 rounded-xl shadow-lg border border-[#3F3A38] max-w-sm"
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
