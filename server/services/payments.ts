import crypto from 'node:crypto';
import type {
  GatewayConfigState,
  Order,
  PaymentProviderId,
  PaymentTransaction,
  StoreSettings,
} from '../../src/types/ecommerce.ts';

export interface PaymentInitResult {
  ok: boolean;
  provider: PaymentProviderId;
  transaction: PaymentTransaction;
  redirectUrl?: string;
  unconfigured?: boolean;
  message: string;
}

export interface PaymentVerifyResult {
  ok: boolean;
  status: 'verified' | 'failed' | 'cancelled';
  refId?: string;
  message: string;
}

export function getGatewayConfigs(settings: StoreSettings): GatewayConfigState[] {
  const zarinpalConfigured = Boolean(process.env.ZARINPAL_MERCHANT_ID?.trim());
  const snappConfigured = Boolean(
    process.env.SNAPP_PAY_CLIENT_ID?.trim() && process.env.SNAPP_PAY_CLIENT_SECRET?.trim(),
  );
  const digipayConfigured = Boolean(process.env.DIGIPAY_API_KEY?.trim());

  return [
    {
      provider: 'cod',
      titleFa: 'پرداخت در محل (هنگام تحویل)',
      subtitleFa: 'تسویه کارت‌خوان یا نقدی هنگام دریافت مرسوله محرمانه',
      isBnpl: false,
      enabledByAdmin: settings.codEnabled,
      configuredInEnv: true,
      operational: settings.codEnabled,
      missingEnvVars: [],
      statusNote: settings.codEnabled ? 'فعال و آماده ثبت سفارش' : 'توسط مدیر غیرفعال شده است',
    },
    {
      provider: 'zarinpal',
      titleFa: 'درگاه پرداخت اینترنتی زرین‌پال',
      subtitleFa: 'پرداخت امن با تمام کارت‌های عضو شبکه شتاب',
      isBnpl: false,
      enabledByAdmin: settings.zarinpalEnabled,
      configuredInEnv: zarinpalConfigured,
      operational: settings.zarinpalEnabled && zarinpalConfigured,
      missingEnvVars: zarinpalConfigured ? [] : ['ZARINPAL_MERCHANT_ID'],
      statusNote: zarinpalConfigured
        ? settings.zarinpalEnabled
          ? 'متصل به درگاه زرین‌پال'
          : 'توسط مدیر غیرفعال شده است'
        : 'کلید پذیرنده (ZARINPAL_MERCHANT_ID) در سرور تنظیم نشده است',
    },
    {
      provider: 'snapppay',
      titleFa: 'پرداخت قسطی اسنپ‌پی (۴ قسط بدون کارمزد)',
      subtitleFa: 'خرید الان، پرداخت در ۴ قسط ماهانه با اعتبار اسنپ‌پی',
      isBnpl: true,
      enabledByAdmin: settings.snapppayEnabled,
      configuredInEnv: snappConfigured,
      operational: settings.snapppayEnabled && snappConfigured,
      missingEnvVars: snappConfigured ? [] : ['SNAPP_PAY_CLIENT_ID', 'SNAPP_PAY_CLIENT_SECRET'],
      statusNote: snappConfigured
        ? settings.snapppayEnabled
          ? 'متصل به اسنپ‌پی'
          : 'توسط مدیر غیرفعال شده است'
        : 'شناسه و کلید اسنپ‌پی در سرور تنظیم نشده است',
    },
    {
      provider: 'digipay',
      titleFa: 'پرداخت اعتباری و قسطی دیجی‌پی',
      subtitleFa: 'پرداخت با کیف پول یا اعتبار اقساطی دیجی‌پی',
      isBnpl: true,
      enabledByAdmin: settings.digipayEnabled,
      configuredInEnv: digipayConfigured,
      operational: settings.digipayEnabled && digipayConfigured,
      missingEnvVars: digipayConfigured ? [] : ['DIGIPAY_API_KEY'],
      statusNote: digipayConfigured
        ? settings.digipayEnabled
          ? 'متصل به دیجی‌پی'
          : 'توسط مدیر غیرفعال شده است'
        : 'کلید API دیجی‌پی در سرور تنظیم نشده است',
    },
  ];
}

export async function initiateOrderPayment(
  order: Order,
  provider: PaymentProviderId,
  settings: StoreSettings,
  callbackBaseUrl: string,
): Promise<PaymentInitResult> {
  const now = new Date().toISOString();
  const configs = getGatewayConfigs(settings);
  const cfg = configs.find((c) => c.provider === provider);

  if (!cfg || !cfg.enabledByAdmin) {
    const tx: PaymentTransaction = {
      id: `pay-${crypto.randomUUID().slice(0, 8)}`,
      orderId: order.id,
      orderNumber: order.orderNumber,
      provider,
      authority: null,
      refId: null,
      amountToman: order.totalToman,
      status: 'failed',
      mode: 'unconfigured',
      gatewayMessage: 'این روش پرداخت توسط مدیر فروشگاه غیرفعال شده است.',
      createdAt: now,
      verifiedAt: null,
    };
    return { ok: false, provider, transaction: tx, message: tx.gatewayMessage };
  }

  if (provider === 'cod') {
    const tx: PaymentTransaction = {
      id: `pay-${crypto.randomUUID().slice(0, 8)}`,
      orderId: order.id,
      orderNumber: order.orderNumber,
      provider: 'cod',
      authority: null,
      refId: null,
      amountToman: order.totalToman,
      status: 'cod_pending',
      mode: 'cod',
      gatewayMessage: 'سفارش با روش پرداخت در محل ثبت شد و پس از تحویل تسویه می‌گردد.',
      createdAt: now,
      verifiedAt: null,
    };
    return { ok: true, provider: 'cod', transaction: tx, message: tx.gatewayMessage };
  }

  if (provider === 'zarinpal') {
    const merchantId = process.env.ZARINPAL_MERCHANT_ID?.trim();
    if (!merchantId) {
      const tx: PaymentTransaction = {
        id: `pay-${crypto.randomUUID().slice(0, 8)}`,
        orderId: order.id,
        orderNumber: order.orderNumber,
        provider: 'zarinpal',
        authority: null,
        refId: null,
        amountToman: order.totalToman,
        status: 'failed',
        mode: 'unconfigured',
        gatewayMessage: 'اتصال درگاه زرین‌پال نیازمند تنظیم متغیر محیطی ZARINPAL_MERCHANT_ID در سرور است.',
        createdAt: now,
        verifiedAt: null,
      };
      return {
        ok: false,
        provider: 'zarinpal',
        transaction: tx,
        unconfigured: true,
        message: tx.gatewayMessage,
      };
    }

    const useSandbox = process.env.ZARINPAL_SANDBOX === 'true';
    const base = useSandbox ? 'https://sandbox.zarinpal.com' : 'https://payment.zarinpal.com';
    try {
      const resp = await fetch(`${base}/pg/v4/payment/request.json`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          merchant_id: merchantId,
          amount: order.totalToman * 10, // Zarinpal v4 uses Rial
          callback_url: `${callbackBaseUrl}/api/payments/callback/zarinpal?orderId=${encodeURIComponent(order.id)}`,
          description: `پرداخت سفارش ${order.orderNumber} در فروشگاه نارین`,
          metadata: {
            mobile: order.customerMobile,
            email: order.customerEmail || undefined,
          },
        }),
      });
      const json = (await resp.json()) as { data?: { code?: number; authority?: string }; errors?: unknown };
      if (json.data?.code === 100 && json.data.authority) {
        const tx: PaymentTransaction = {
          id: `pay-${crypto.randomUUID().slice(0, 8)}`,
          orderId: order.id,
          orderNumber: order.orderNumber,
          provider: 'zarinpal',
          authority: json.data.authority,
          refId: null,
          amountToman: order.totalToman,
          status: 'initiated',
          mode: 'live',
          gatewayMessage: 'درخواست پرداخت به درگاه زرین‌پال ارسال شد.',
          createdAt: now,
          verifiedAt: null,
        };
        return {
          ok: true,
          provider: 'zarinpal',
          transaction: tx,
          redirectUrl: `${base}/pg/StartPay/${json.data.authority}`,
          message: tx.gatewayMessage,
        };
      }
      const failTx: PaymentTransaction = {
        id: `pay-${crypto.randomUUID().slice(0, 8)}`,
        orderId: order.id,
        orderNumber: order.orderNumber,
        provider: 'zarinpal',
        authority: null,
        refId: null,
        amountToman: order.totalToman,
        status: 'failed',
        mode: 'live',
        gatewayMessage: 'خطا در ایجاد تراکنش زرین‌پال.',
        createdAt: now,
        verifiedAt: null,
      };
      return { ok: false, provider: 'zarinpal', transaction: failTx, message: failTx.gatewayMessage };
    } catch (err) {
      console.error('Zarinpal request error:', err);
      const errTx: PaymentTransaction = {
        id: `pay-${crypto.randomUUID().slice(0, 8)}`,
        orderId: order.id,
        orderNumber: order.orderNumber,
        provider: 'zarinpal',
        authority: null,
        refId: null,
        amountToman: order.totalToman,
        status: 'failed',
        mode: 'live',
        gatewayMessage: 'عدم دسترسی شبکه به درگاه زرین‌پال.',
        createdAt: now,
        verifiedAt: null,
      };
      return { ok: false, provider: 'zarinpal', transaction: errTx, message: errTx.gatewayMessage };
    }
  }

  // Snapp Pay / Digipay adapters — strictly require server env credentials
  const unconfiguredTx: PaymentTransaction = {
    id: `pay-${crypto.randomUUID().slice(0, 8)}`,
    orderId: order.id,
    orderNumber: order.orderNumber,
    provider,
    authority: null,
    refId: null,
    amountToman: order.totalToman,
    status: 'failed',
    mode: 'unconfigured',
    gatewayMessage: cfg.statusNote,
    createdAt: now,
    verifiedAt: null,
  };
  return {
    ok: false,
    provider,
    transaction: unconfiguredTx,
    unconfigured: true,
    message: cfg.statusNote,
  };
}

export async function verifyZarinpalTransaction(
  authority: string,
  amountToman: number,
  statusParam: string,
): Promise<PaymentVerifyResult> {
  if (statusParam !== 'OK') {
    return {
      ok: false,
      status: 'cancelled',
      message: 'پرداخت توسط کاربر لغو شد یا در درگاه به پایان نرسید.',
    };
  }
  const merchantId = process.env.ZARINPAL_MERCHANT_ID?.trim();
  if (!merchantId) {
    return {
      ok: false,
      status: 'failed',
      message: 'کلید پذیرنده زرین‌پال در سرور تنظیم نشده است.',
    };
  }
  const useSandbox = process.env.ZARINPAL_SANDBOX === 'true';
  const base = useSandbox ? 'https://sandbox.zarinpal.com' : 'https://payment.zarinpal.com';
  try {
    const resp = await fetch(`${base}/pg/v4/payment/verify.json`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        merchant_id: merchantId,
        amount: amountToman * 10,
        authority,
      }),
    });
    const json = (await resp.json()) as { data?: { code?: number; ref_id?: number } };
    if ((json.data?.code === 100 || json.data?.code === 101) && json.data.ref_id) {
      return {
        ok: true,
        status: 'verified',
        refId: String(json.data.ref_id),
        message: 'تراکنش با موفقیت در زرین‌پال تأیید شد.',
      };
    }
    return {
      ok: false,
      status: 'failed',
      message: 'تأیید تراکنش توسط درگاه بانکی رد شد.',
    };
  } catch (err) {
    console.error('Zarinpal verify error:', err);
    return {
      ok: false,
      status: 'failed',
      message: 'خطا در برقراری ارتباط با سرویس استعلام زرین‌پال.',
    };
  }
}
