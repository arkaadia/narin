import fs from 'node:fs';
import type { Request, Response } from 'express';
import type { AuthRequest } from '../../../services/auth.ts';
import type { FittingAssetKind } from '../../../../src/modules/virtual-fitting/types/index.ts';
import {
  type UpsertVirtualGarmentInput,
  VirtualFittingError,
  deleteAdmin3dAsset,
  deleteAdminVirtualGarment,
  getAdmin3dStudioOverview,
  getStorefrontProduct3dBundle,
  getVirtualAssetFileForDelivery,
  listPublicShowroom3dBundle,
  saveUploaded3dAsset,
  updateVirtualFittingSettings,
  upsertAdminVirtualGarment,
} from '../services/virtualFittingService.ts';

const VALID_ASSET_KINDS: FittingAssetKind[] = [
  'mannequin_glb',
  'garment_glb',
  'texture_albedo',
  'texture_normal',
  'texture_roughness',
  'texture_ao',
  'pattern_ref',
];

function handleServiceError(res: Response, err: unknown, fallbackMessage: string) {
  if (err instanceof VirtualFittingError) {
    return res.status(err.statusCode).json({ error: err.message });
  }
  console.error('[NARIN 3D]', err);
  return res.status(500).json({ error: fallbackMessage });
}

export function createVirtualFittingController(getUsePostgres: () => boolean) {
  return {
    getProduct3dBundle: async (req: Request, res: Response) => {
      try {
        const bundle = await getStorefrontProduct3dBundle(getUsePostgres(), req.params.idOrSlug);
        res.json(bundle);
      } catch (err) {
        handleServiceError(res, err, 'خطا در دریافت اطلاعات نمایش سه‌بعدی محصول.');
      }
    },

    getPublicShowroom: async (_req: Request, res: Response) => {
      try {
        const bundle = await listPublicShowroom3dBundle(getUsePostgres());
        res.json(bundle);
      } catch (err) {
        handleServiceError(res, err, 'خطا در بارگذاری آتلیه سه‌بعدی نارین.');
      }
    },

    serveAssetFile: async (req: Request, res: Response) => {
      try {
        const found = await getVirtualAssetFileForDelivery(getUsePostgres(), req.params.assetId);
        if (!found) {
          return res.status(404).json({ error: 'فایل سه‌بعدی مورد نظر یافت نشد.' });
        }
        const { asset, absolutePath } = found;
        const stat = fs.statSync(absolutePath);
        res.setHeader('Content-Type', asset.mimeType);
        res.setHeader('Content-Length', String(stat.size));
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'public, max-age=86400');
        fs.createReadStream(absolutePath).pipe(res);
      } catch (err) {
        handleServiceError(res, err, 'خطا در ارسال فایل سه‌بعدی.');
      }
    },

    getAdminOverview: async (_req: AuthRequest, res: Response) => {
      try {
        const overview = await getAdmin3dStudioOverview(getUsePostgres());
        res.json(overview);
      } catch (err) {
        handleServiceError(res, err, 'خطا در بارگذاری استودیو سه‌بعدی.');
      }
    },

    uploadAsset: async (req: AuthRequest, res: Response) => {
      try {
        const file = (req as AuthRequest & { file?: Express.Multer.File }).file;
        if (!file || !file.buffer) {
          return res.status(400).json({ error: 'هیچ فایلی برای آپلود ارسال نشده است.' });
        }
        const rawKind = String(req.body?.assetKind || 'garment_glb') as FittingAssetKind;
        if (!VALID_ASSET_KINDS.includes(rawKind)) {
          return res.status(400).json({ error: 'نوع فایل سه‌بعدی نامعتبر است.' });
        }

        const asset = await saveUploaded3dAsset({
          usePostgres: getUsePostgres(),
          assetKind: rawKind,
          originalFilename: file.originalname,
          buffer: file.buffer,
          actorId: req.authUser!.id,
          actorLabel: req.authUser!.fullName,
        });
        res.status(201).json({ asset });
      } catch (err) {
        handleServiceError(res, err, 'خطا در ذخیره‌سازی فایل سه‌بعدی.');
      }
    },

    upsertGarment: async (req: AuthRequest, res: Response) => {
      try {
        const garment = await upsertAdminVirtualGarment({
          usePostgres: getUsePostgres(),
          input: req.body as UpsertVirtualGarmentInput,
          actorId: req.authUser!.id,
          actorLabel: req.authUser!.fullName,
        });
        res.json({ garment });
      } catch (err) {
        handleServiceError(res, err, 'خطا در ذخیره تنظیمات مدل سه‌بعدی محصول.');
      }
    },

    deleteGarment: async (req: AuthRequest, res: Response) => {
      try {
        await deleteAdminVirtualGarment({
          usePostgres: getUsePostgres(),
          garmentId: req.params.garmentId,
          actorId: req.authUser!.id,
          actorLabel: req.authUser!.fullName,
        });
        res.json({ ok: true });
      } catch (err) {
        handleServiceError(res, err, 'خطا در حذف مدل سه‌بعدی محصول.');
      }
    },

    deleteAsset: async (req: AuthRequest, res: Response) => {
      try {
        await deleteAdmin3dAsset({
          usePostgres: getUsePostgres(),
          assetId: req.params.assetId,
          actorId: req.authUser!.id,
          actorLabel: req.authUser!.fullName,
        });
        res.json({ ok: true });
      } catch (err) {
        handleServiceError(res, err, 'خطا در حذف فایل سه‌بعدی.');
      }
    },

    updateSettings: async (req: AuthRequest, res: Response) => {
      try {
        const settings = await updateVirtualFittingSettings({
          usePostgres: getUsePostgres(),
          patch: req.body,
          actorId: req.authUser!.id,
          actorLabel: req.authUser!.fullName,
        });
        res.json({ settings });
      } catch (err) {
        handleServiceError(res, err, 'خطا در ذخیره تنظیمات استودیو سه‌بعدی.');
      }
    },
  };
}
