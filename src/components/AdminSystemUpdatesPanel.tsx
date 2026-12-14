import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileText,
  History,
  RefreshCw,
  RotateCcw,
  Server,
  ShieldCheck,
} from 'lucide-react';
import type { ReleaseChannel, UpdateStatus } from '../types/ecommerce.ts';
import { api } from '../lib/api.ts';
import { formatJalaliDateTime, toPersianDigits } from '../lib/formatters.ts';

type SystemOverview = Awaited<ReturnType<typeof api.getAdminSystemUpdates>>;

const UPDATE_STATUS_LABELS: Record<UpdateStatus, string> = {
  idle: 'آماده',
  checking: 'در حال بررسی نسخه جدید',
  update_available: 'به‌روزرسانی جدید موجود است',
  downloading: 'در حال دانلود بسته',
  verifying: 'در حال بررسی امضای SHA-256',
  preparing_backup: 'در حال تهیه نسخه پشتیبان',
  installing: 'در حال استخراج و نصب فایل‌ها',
  running_migrations: 'در حال اجرای مایگریشن پایگاه‌داده',
  restarting_services: 'در حال راه‌اندازی مجدد سرویس',
  verifying_health: 'در حال بررسی سلامت سیستم',
  completed: 'به‌روزرسانی با موفقیت انجام شد',
  failed: 'به‌روزرسانی ناموفق بود',
  rolled_back: 'بازگشت به نسخه قبلی (Rollback)',
};

const UPDATE_STATUS_STYLES: Record<UpdateStatus, string> = {
  idle: 'bg-[#FAF7F2] text-[#57534E] border-[#E8DFD2]',
  checking: 'bg-[#FAF7F2] text-[#292524] border-[#C89B9B]',
  update_available: 'bg-[#FDF6F5] text-[#8B4C4C] border-[#EAD5D3]',
  downloading: 'bg-[#FAF7F2] text-[#292524] border-[#C89B9B]',
  verifying: 'bg-[#FAF7F2] text-[#292524] border-[#C89B9B]',
  preparing_backup: 'bg-[#FAF7F2] text-[#292524] border-[#C89B9B]',
  installing: 'bg-[#FAF7F2] text-[#292524] border-[#C89B9B]',
  running_migrations: 'bg-[#FAF7F2] text-[#292524] border-[#C89B9B]',
  restarting_services: 'bg-[#FAF7F2] text-[#292524] border-[#C89B9B]',
  verifying_health: 'bg-[#FAF7F2] text-[#292524] border-[#C89B9B]',
  completed: 'bg-[#F2F7F3] text-[#2E6041] border-[#C4DFC9]',
  failed: 'bg-[#FDF2F2] text-[#8B3A3A] border-[#E5B8B8]',
  rolled_back: 'bg-[#FEF9EC] text-[#8A6116] border-[#F3D89A]',
};

export function AdminSystemUpdatesPanel({ showToast }: { showToast: (msg: string) => void }) {
  const [data, setData] = useState<SystemOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<null | 'check' | 'download' | 'install' | 'channel'>(null);
  const [showReleaseNotes, setShowReleaseNotes] = useState(true);
  const [showHistory, setShowHistory] = useState(true);
  const [confirmInstall, setConfirmInstall] = useState(false);

  const loadSystemData = useCallback(async () => {
    try {
      const res = await api.getAdminSystemUpdates();
      setData(res);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'خطا در دریافت اطلاعات نسخه و به‌روزرسانی');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    loadSystemData();
  }, [loadSystemData]);

  const handleChannelChange = async (channel: ReleaseChannel) => {
    setBusyAction('channel');
    try {
      const res = await api.adminSetUpdateChannel(channel);
      setData((prev) => (prev ? { ...prev, state: res.state } : prev));
      showToast(`کانال دریافت به ${channel === 'stable' ? 'پایدار (Stable)' : 'آزمایشی (Beta)'} تغییر یافت.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'خطا در تغییر کانال');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCheck = async () => {
    setBusyAction('check');
    setConfirmInstall(false);
    try {
      const res = await api.adminCheckForUpdates(data?.state.channel);
      setData((prev) => (prev ? { ...prev, state: res.state } : prev));
      showToast(res.state.statusMessage);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'بررسی به‌روزرسانی ناموفق بود');
      await loadSystemData();
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownload = async () => {
    setBusyAction('download');
    try {
      const res = await api.adminDownloadUpdate();
      setData((prev) => (prev ? { ...prev, state: res.state } : prev));
      showToast(`بسته نسخه ${res.result.version} دانلود و امضای SHA-256 آن تأیید شد.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'دانلود یا تأیید بسته ناموفق بود');
      await loadSystemData();
    } finally {
      setBusyAction(null);
    }
  };

  const handleInstall = async () => {
    setBusyAction('install');
    setConfirmInstall(false);
    try {
      const res = await api.adminInstallUpdate();
      setData(res.overview);
      showToast(
        res.record.status === 'completed'
          ? `به‌روزرسانی به نسخه ${res.record.targetVersion} با موفقیت کامل شد.`
          : 'فرآیند نصب کامل نشد.',
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'اجرای به‌روزرسانی با خطا مواجه شد');
      await loadSystemData();
    } finally {
      setBusyAction(null);
    }
  };

  if (loading || !data) {
    return (
      <div className="bg-white border border-[#E8DFD2] rounded-xl p-6 text-xs text-[#78716C]">
        در حال بارگذاری وضعیت نسخه و به‌روزرسانی‌های سیستم...
      </div>
    );
  }

  const { installedVersion, state, config, health, history } = data;
  const latest = state.latestManifest;
  const isBusy = busyAction !== null;

  return (
    <div className="space-y-6">
      {/* Header & Version Summary Cards */}
      <div className="bg-white border border-[#E8DFD2] rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#F3EDE3] pb-4">
          <div className="space-y-1">
            <div className="text-[11px] text-[#78716C]">تنظیمات ← سیستم ← به‌روزرسانی‌ها</div>
            <h2 className="text-base font-bold text-[#292524]">مدیریت نسخه و به‌روزرسانی امن نارین</h2>
            <p className="text-xs text-[#78716C]">
              بررسی بسته‌های انتشار تأییدشده با SHA-256، پشتیبان‌گیری پیش از ارتقا و بازگشت خودکار در خطا
            </p>
          </div>
          <span
            className={`px-3 py-1 rounded-lg border text-xs font-medium ${UPDATE_STATUS_STYLES[state.status]}`}
          >
            {UPDATE_STATUS_LABELS[state.status]}
          </span>
        </div>

        {/* Version & Environment Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="bg-[#FAF7F2] border border-[#E8DFD2] rounded-xl p-3.5 space-y-1">
            <div className="text-[#78716C]">نسخه نصب‌شده فعلی</div>
            <div className="text-base font-bold text-[#292524] font-mono" dir="ltr">
              v{installedVersion.version}
            </div>
            <div className="text-[11px] text-[#78716C] font-mono" dir="ltr">
              {installedVersion.releaseId}
            </div>
          </div>

          <div className="bg-[#FAF7F2] border border-[#E8DFD2] rounded-xl p-3.5 space-y-1">
            <div className="text-[#78716C]">آخرین نسخه شناسایی‌شده</div>
            <div className="text-base font-bold text-[#292524] font-mono" dir="ltr">
              {latest ? `v${latest.version}` : '—'}
            </div>
            <div className="text-[11px] text-[#78716C]">
              {state.updateAvailable
                ? 'نسخه جدید قابل دریافت'
                : state.lastCheckedAt
                  ? 'به‌روز است'
                  : 'هنوز بررسی نشده'}
            </div>
          </div>

          <div className="bg-[#FAF7F2] border border-[#E8DFD2] rounded-xl p-3.5 space-y-1">
            <div className="text-[#78716C]">کانال دریافت نسخه</div>
            <select
              aria-label="کانال دریافت نسخه"
              disabled={isBusy}
              value={state.channel}
              onChange={(e) => handleChannelChange(e.target.value as ReleaseChannel)}
              className="w-full bg-white border border-[#E8DFD2] rounded-lg px-2.5 py-1.5 text-xs font-medium text-[#292524]"
            >
              <option value="stable">پایدار (Stable)</option>
              <option value="beta">آزمایشی (Beta)</option>
            </select>
            <div className="text-[11px] text-[#78716C]">
              {state.lastCheckedAt
                ? `آخرین بررسی: ${formatJalaliDateTime(state.lastCheckedAt)}`
                : 'بررسی خودکار ثبت نشده'}
            </div>
          </div>

          <div className="bg-[#FAF7F2] border border-[#E8DFD2] rounded-xl p-3.5 space-y-1">
            <div className="text-[#78716C]">سلامت سیستم و پایگاه‌داده</div>
            <div className="flex items-center gap-1.5 font-semibold text-[#292524]">
              <Server className="w-3.5 h-3.5 text-[#C89B9B]" />
              <span>{health.healthy ? 'آماده به‌روزرسانی' : 'نیازمند بررسی'}</span>
            </div>
            <div className="text-[11px] text-[#78716C] tabular-nums">
              فضای آزاد: {toPersianDigits(health.diskFreeMb)} مگابایت · اسکیما {installedVersion.dbSchemaVersion}
            </div>
          </div>
        </div>

        {/* Manifest Source Notice */}
        <div className="flex flex-wrap items-center justify-between gap-2 bg-[#FAF7F2] border border-[#E8DFD2] rounded-xl px-4 py-3 text-xs">
          <div className="flex items-center gap-2 text-[#57534E]">
            <ShieldCheck className="w-4 h-4 text-[#C89B9B] shrink-0" />
            <span>
              منبع انتشار:{' '}
              {config.manifestConfigured ? (
                <span className="font-mono text-[#292524]" dir="ltr">
                  {config.manifestHost}
                </span>
              ) : (
                <span className="text-[#8B4C4C]">
                  متغیر محیطی UPDATE_MANIFEST_URL تنظیم نشده است.
                </span>
              )}
            </span>
          </div>
          <div className="text-[11px] text-[#78716C] font-mono" dir="ltr">
            DB: {health.databaseMode} | Service: {config.serviceName}
          </div>
        </div>

        {/* Status Message & Progress */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="text-[#292524] font-medium">{state.statusMessage}</span>
            <span className="tabular-nums text-[#78716C]">{toPersianDigits(state.progressPercent)}٪</span>
          </div>
          <div className="w-full h-2 bg-[#F3EDE3] rounded-full overflow-hidden">
            <div
              className="h-full bg-[#292524] transition-all duration-300"
              style={{ width: `${Math.max(0, Math.min(100, state.progressPercent))}%` }}
            />
          </div>
          {state.lastError && (
            <div className="bg-[#FDF2F2] border border-[#E5B8B8] text-[#8B3A3A] rounded-lg p-3 text-xs flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{state.lastError}</span>
            </div>
          )}
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center gap-2.5 pt-2">
          <button
            type="button"
            disabled={isBusy}
            onClick={handleCheck}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#292524] text-white text-xs font-medium rounded-lg disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busyAction === 'check' ? 'animate-spin' : ''}`} />
            <span>{busyAction === 'check' ? 'در حال بررسی...' : 'بررسی به‌روزرسانی'}</span>
          </button>

          {latest && (
            <button
              type="button"
              onClick={() => setShowReleaseNotes((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-[#E8DFD2] text-[#292524] text-xs font-medium rounded-lg hover:border-[#292524]"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>{showReleaseNotes ? 'بستن یادداشت انتشار' : 'مشاهده یادداشت انتشار'}</span>
            </button>
          )}

          {state.updateAvailable && state.compatibilityOk && !state.downloadedChecksumVerified && (
            <button
              type="button"
              disabled={isBusy}
              onClick={handleDownload}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#C89B9B] text-white text-xs font-medium rounded-lg disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{busyAction === 'download' ? 'در حال دانلود و تأیید...' : 'دانلود و تأیید بسته'}</span>
            </button>
          )}

          {state.updateAvailable && state.downloadedChecksumVerified && !confirmInstall && (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => setConfirmInstall(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#2E6041] text-white text-xs font-medium rounded-lg disabled:opacity-50"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>نصب به‌روزرسانی تأییدشده</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowHistory((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-[#E8DFD2] text-[#292524] text-xs font-medium rounded-lg hover:border-[#292524] mr-auto"
          >
            <History className="w-3.5 h-3.5" />
            <span>تاریخچه به‌روزرسانی‌ها ({toPersianDigits(history.length)})</span>
          </button>
        </div>

        {/* Confirm Install Guard */}
        {confirmInstall && latest && (
          <div className="bg-[#FEF9EC] border border-[#F3D89A] rounded-xl p-4 space-y-3 text-xs">
            <div className="font-bold text-[#8A6116]">
              تأیید نهایی نصب نسخه {latest.version}
            </div>
            <p className="text-[#57534E] leading-relaxed">
              پیش از اعمال تغییرات، نسخه پشتیبان کامل از پیکربندی و پایگاه‌داده ایجاد می‌شود، داده‌های مشتریان و
              فایل‌های آپلودی بدون تغییر حفظ می‌شوند و در صورت خطا در بررسی سلامت، سیستم به نسخه قبلی بازمی‌گردد.
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={isBusy}
                onClick={handleInstall}
                className="px-4 py-2 bg-[#292524] text-white rounded-lg text-xs font-medium disabled:opacity-50"
              >
                {busyAction === 'install' ? 'در حال نصب و راه‌اندازی...' : 'تأیید و شروع نصب'}
              </button>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => setConfirmInstall(false)}
                className="px-4 py-2 bg-white border border-[#E8DFD2] text-[#292524] rounded-lg text-xs"
              >
                انصراف
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Release Notes Panel */}
      {latest && showReleaseNotes && (
        <div className="bg-white border border-[#E8DFD2] rounded-xl p-6 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F3EDE3] pb-3">
            <div>
              <h3 className="text-sm font-bold text-[#292524]">
                جزئیات انتشار نسخه <span className="font-mono" dir="ltr">v{latest.version}</span>
              </h3>
              <div className="text-[11px] text-[#78716C] font-mono mt-0.5" dir="ltr">
                {latest.releaseId} · {latest.releaseDate} · channel: {latest.channel}
              </div>
            </div>
            <div className="flex items-center gap-2">
              {state.downloadedChecksumVerified && (
                <span className="px-2.5 py-1 bg-[#F2F7F3] text-[#2E6041] border border-[#C4DFC9] rounded-md text-[11px]">
                  SHA-256 تأیید شده
                </span>
              )}
              {latest.mandatory && (
                <span className="px-2.5 py-1 bg-[#FDF2F2] text-[#8B3A3A] border border-[#E5B8B8] rounded-md text-[11px]">
                  به‌روزرسانی ضروری
                </span>
              )}
            </div>
          </div>

          {!state.compatibilityOk && state.compatibilityReason && (
            <div className="bg-[#FDF2F2] border border-[#E5B8B8] text-[#8B3A3A] rounded-lg p-3">
              {state.compatibilityReason}
            </div>
          )}

          <p className="text-[#292524] whitespace-pre-line leading-relaxed">{latest.releaseNotes}</p>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-[#F3EDE3] text-[11px] text-[#78716C] font-mono" dir="ltr">
            <div>Min Compatible: v{latest.minCompatibleVersion}</div>
            <div>DB Migration: {latest.requiredDbMigrationVersion}</div>
            <div className="truncate">SHA-256: {latest.sha256.slice(0, 20)}...</div>
          </div>
        </div>
      )}

      {/* Update History & Audit */}
      {showHistory && (
        <div className="bg-white border border-[#E8DFD2] rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-[#292524] flex items-center gap-2">
              <RotateCcw className="w-4 h-4 text-[#C89B9B]" />
              <span>تاریخچه به‌روزرسانی‌ها و بازگشت‌های سیستم</span>
            </h3>
          </div>

          {history.length === 0 ? (
            <p className="text-xs text-[#78716C]">هنوز عملیات به‌روزرسانی سیستمی ثبت نشده است.</p>
          ) : (
            <div className="divide-y divide-[#F3EDE3] text-xs">
              {history.map((item) => (
                <div key={item.id} className="py-3.5 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-[#292524]" dir="ltr">
                        v{item.previousVersion} → v{item.targetVersion}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded border text-[11px] ${UPDATE_STATUS_STYLES[item.status]}`}
                      >
                        {UPDATE_STATUS_LABELS[item.status] || item.status}
                      </span>
                    </div>
                    <span className="text-[11px] text-[#78716C] tabular-nums">
                      {formatJalaliDateTime(item.startedAt)}
                    </span>
                  </div>

                  <div className="text-[11px] text-[#57534E] flex flex-wrap gap-x-4 gap-y-1">
                    <span>مدیر اجراکننده: {item.initiatedByLabel}</span>
                    <span>امضای بسته: {item.checksumVerified ? 'تأییدشده' : 'تأییدنشده'}</span>
                    <span>مایگریشن: {item.migrationResult}</span>
                    <span>سلامت: {item.healthCheckResult}</span>
                    {item.backupId && (
                      <span className="font-mono" dir="ltr">
                        Backup: {item.backupId}
                      </span>
                    )}
                  </div>

                  {item.errorDetails && (
                    <div className="text-[11px] text-[#8B3A3A] bg-[#FDF2F2] border border-[#E5B8B8] rounded px-2.5 py-1.5">
                      {item.errorDetails}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
