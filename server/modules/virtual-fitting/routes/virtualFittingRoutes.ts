import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { createVirtualFittingController } from '../controllers/virtualFittingController.ts';

export function createVirtualFittingRouter(deps: {
  getUsePostgres: () => boolean;
  requireAdmin: (req: Request, res: Response, next: NextFunction) => unknown;
}) {
  const router = express.Router();
  const controller = createVirtualFittingController(deps.getUsePostgres);

  // Memory upload cap up to 100 MB (further validated per store settings & magic bytes in service)
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: 100 * 1024 * 1024,
      files: 1,
    },
  });

  // Public self-hosted 3D storefront endpoints
  router.get('/3d/products/:idOrSlug', controller.getProduct3dBundle);
  router.get('/3d/showroom', controller.getPublicShowroom);
  router.get('/3d/assets/:assetId/file', controller.serveAssetFile);

  // Admin NARIN 3D STUDIO endpoints
  router.get('/admin/3d/overview', deps.requireAdmin, controller.getAdminOverview);
  router.post(
    '/admin/3d/upload',
    deps.requireAdmin,
    (req, res, next) => {
      upload.single('file')(req, res, (err: unknown) => {
        if (err instanceof multer.MulterError) {
          if (err.code === 'LIMIT_FILE_SIZE') {
            return res.status(400).json({ error: 'حجم فایل از سقف مجاز ۱۰۰ مگابایت بیشتر است.' });
          }
          return res.status(400).json({ error: `خطا در دریافت فایل آپلودی: ${err.message}` });
        }
        if (err) {
          return res.status(400).json({ error: 'آپلود فایل سه‌بعدی ناموفق بود.' });
        }
        next();
      });
    },
    controller.uploadAsset,
  );
  router.post('/admin/3d/garments', deps.requireAdmin, controller.upsertGarment);
  router.delete('/admin/3d/garments/:garmentId', deps.requireAdmin, controller.deleteGarment);
  router.delete('/admin/3d/assets/:assetId', deps.requireAdmin, controller.deleteAsset);
  router.patch('/admin/3d/settings', deps.requireAdmin, controller.updateSettings);

  return router;
}
