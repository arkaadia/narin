export const SITE_BRAND_NAME = 'لباس زیر زنانه نارین';
export const DEFAULT_SEO_TITLE = 'لباس زیر زنانه نارین | خرید انواع سوتین، شورت و ست';
export const DEFAULT_SEO_DESCRIPTION =
  'خرید اینترنتی لباس زیر زنانه نارین: انواع سوتین توری و بدون فنر، برالت، شورت لیزری و نخی، ست لباس زیر، بادی، گن فرم‌دهنده و لباس خواب ابریشمی با ارسال محرمانه.';
export const DEFAULT_SEO_KEYWORDS = [
  'لباس زیر زنانه نارین',
  'لباس زیر زنانه',
  'خرید لباس زیر',
  'انواع لباس زیر زنانه',
  'مدل‌های لباس زیر زنانه',
  'سوتین توری',
  'سوتین بدون فنر',
  'برالت زنانه',
  'شورت زنانه نخی',
  'شورت لیزری بدون درز',
  'ست لباس زیر زنانه',
  'بادی زنانه توری',
  'لباس خواب ابریشمی',
  'گن فرم‌دهنده',
  'لباس خانگی زنانه',
  'خرید محرمانه لباس زیر',
];

export const HOME_FAQ_ITEMS: Array<{ question: string; answer: string }> = [
  {
    question: 'در فروشگاه لباس زیر زنانه نارین چه مدل‌هایی عرضه می‌شود؟',
    answer:
      'در نارین انواع مدل‌های لباس زیر زنانه شامل سوتین توری و بدون فنر، برالت، شورت نخی و لیزری بدون درز، ست‌های لباس زیر روزمره و مجلسی، بادی توری، گن فرم‌دهنده و لباس خواب ابریشمی موجود است.',
  },
  {
    question: 'چگونه سایز دقیق سوتین و لباس زیر زنانه را انتخاب کنیم؟',
    answer:
      'ابتدا دور زیر سینه را به سانتی‌متر اندازه بگیرید (۷۰، ۷۵، ۸۰، ۸۵ و بالاتر) و سپس پرترین بخش سینه را اندازه بزنید. اختلاف این دو عدد سایز کاپ (A تا D) را مشخص می‌کند. همچنین می‌توانید جدول راهنمای سایز و نمایش سه‌بعدی روی مانکن را بررسی کنید.',
  },
  {
    question: 'تفاوت برالت با سوتین فنردار چیست؟',
    answer:
      'برالت بدون فنر و بدون اسفنج ضخیم طراحی می‌شود و برای استفاده روزمره، راحتی بالا و تن‌خور طبیعی عالی است؛ در حالی که سوتین فنردار برای فرم‌دهی و پشتیبانی بیشتر زیر لباس‌های مجلسی پیشنهاد می‌شود.',
  },
  {
    question: 'آیا سفارش‌های لباس زیر زنانه با بسته‌بندی محرمانه ارسال می‌شوند؟',
    answer:
      'بله. تمام سفارش‌ها در جعبه مقوایی ساده بدون لوگو یا نام محتوا، با پلمپ بهداشتی اختصاصی و برچسب فرستنده خنثی («گالری نارین») به سراسر ایران ارسال می‌شوند.',
  },
  {
    question: 'بهترین روش شست‌وشوی لباس زیر دانتل، توری و ابریشمی چیست؟',
    answer:
      'برای حفظ لطافت و فرم کاپ، لباس زیر دانتل و ابریشمی را با آب سرد (حداکثر ۳۰ درجه) و شوینده ملایم به‌صورت دستی بشویید یا در ماشین لباسشویی داخل کیسه توری محافظ قرار دهید و از خشک‌کن استفاده نکنید.',
  },
];

export function getCategoryHref(slug?: string): string {
  if (!slug || slug === 'all') return '/?view=catalog';
  return `/?category=${encodeURIComponent(slug)}`;
}

export function getProductHref(slug: string): string {
  return `/?product=${encodeURIComponent(slug)}`;
}

export function getCmsHref(slug: string): string {
  return `/?page=${encodeURIComponent(slug)}`;
}

export function getTryOnHref(productId?: string, variantId?: string): string {
  const params = new URLSearchParams();
  params.set('view', 'tryon');
  if (productId) params.set('productId', productId);
  if (variantId) params.set('variantId', variantId);
  return `/?${params.toString()}`;
}

export function getTrackingHref(orderNumber?: string): string {
  if (!orderNumber) return '/?view=tracking';
  return `/?view=tracking&orderNumber=${encodeURIComponent(orderNumber)}`;
}

interface ApplySeoOptions {
  title: string;
  description: string;
  keywords?: string[];
  canonicalPath?: string;
  ogType?: 'website' | 'product' | 'article';
  ogImage?: string;
  robots?: string;
}

function upsertMeta(selector: string, attrs: Record<string, string>, content: string) {
  let el = document.head.querySelector<HTMLMetaElement>(selector);
  if (!el) {
    el = document.createElement('meta');
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, v);
    }
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function upsertCanonical(href: string) {
  let link = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!link) {
    link = document.createElement('link');
    link.setAttribute('rel', 'canonical');
    document.head.appendChild(link);
  }
  link.setAttribute('href', href);
}

export function applyPageSeo(options: ApplySeoOptions): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;

  const {
    title,
    description,
    keywords = DEFAULT_SEO_KEYWORDS,
    canonicalPath = window.location.pathname + window.location.search,
    ogType = 'website',
    ogImage = '/src/assets/images/hero_editorial_silk_1796629120700.jpg',
    robots = 'index, follow',
  } = options;

  const origin = window.location.origin;
  const fullUrl = canonicalPath.startsWith('http') ? canonicalPath : `${origin}${canonicalPath}`;
  const fullImage = ogImage.startsWith('http') ? ogImage : `${origin}${ogImage}`;

  document.title = title;
  upsertMeta('meta[name="description"]', { name: 'description' }, description);
  upsertMeta('meta[name="keywords"]', { name: 'keywords' }, keywords.join('، '));
  upsertMeta('meta[name="robots"]', { name: 'robots' }, robots);
  upsertCanonical(fullUrl);

  upsertMeta('meta[property="og:type"]', { property: 'og:type' }, ogType);
  upsertMeta('meta[property="og:locale"]', { property: 'og:locale' }, 'fa_IR');
  upsertMeta('meta[property="og:site_name"]', { property: 'og:site_name' }, SITE_BRAND_NAME);
  upsertMeta('meta[property="og:title"]', { property: 'og:title' }, title);
  upsertMeta('meta[property="og:description"]', { property: 'og:description' }, description);
  upsertMeta('meta[property="og:url"]', { property: 'og:url' }, fullUrl);
  upsertMeta('meta[property="og:image"]', { property: 'og:image' }, fullImage);

  upsertMeta('meta[name="twitter:card"]', { name: 'twitter:card' }, 'summary_large_image');
  upsertMeta('meta[name="twitter:title"]', { name: 'twitter:title' }, title);
  upsertMeta('meta[name="twitter:description"]', { name: 'twitter:description' }, description);
  upsertMeta('meta[name="twitter:image"]', { name: 'twitter:image' }, fullImage);
}

export function buildHomeFaqJsonLd() {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: HOME_FAQ_ITEMS.map((item) => ({
      '@type': 'Question',
      name: item.question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: item.answer,
      },
    })),
  };
}

export function buildBreadcrumbJsonLd(items: Array<{ name: string; path: string }>) {
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://narin-atelier.ir';
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, idx) => ({
      '@type': 'ListItem',
      position: idx + 1,
      name: item.name,
      item: item.path.startsWith('http') ? item.path : `${origin}${item.path}`,
    })),
  };
}
