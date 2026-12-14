import type { Product } from '../../../types/ecommerce.ts';
import type {
  FabricPreset,
  FittingAssetKind,
  GarmentPreparationStatus,
  HydratedVirtualGarment,
  MannequinBodyType,
  Product3dViewBundle,
  VirtualAvatar,
  VirtualFittingAsset,
  VirtualFittingSettings,
} from '../types/index.ts';

function getGuestIdHeader(): string {
  try {
    return sessionStorage.getItem('narin_guest_id') || 'g_session';
  } catch {
    return 'g_session';
  }
}

async function fetch3dJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const isFormData = typeof FormData !== 'undefined' && init.body instanceof FormData;
  if (!isFormData && init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  headers.set('x-guest-id', getGuestIdHeader());
  headers.set('X-Requested-With', 'XMLHttpRequest');

  const resp = await fetch(url, {
    ...init,
    headers,
    credentials: 'include',
  });
  const raw = await resp.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
  } catch {
    parsed = {};
  }
  if (!resp.ok) {
    throw new Error(String(parsed.error || 'خطا در ارتباط با سرویس مدل سه‌بعدی'));
  }
  return parsed as T;
}

export interface Admin3dOverviewResponse {
  avatars: Array<VirtualAvatar & { assetUrl: string | null }>;
  garments: HydratedVirtualGarment[];
  assets: Array<VirtualFittingAsset & { url: string }>;
  settings: VirtualFittingSettings;
}

export interface UpsertGarmentPayload {
  productId: string;
  avatarId: string;
  glbAssetId: string | null;
  titleFa: string;
  preparationStatus: GarmentPreparationStatus;
  is3dEnabled: boolean;
  positionX: number;
  positionY: number;
  positionZ: number;
  rotationX: number;
  rotationY: number;
  rotationZ: number;
  scaleX: number;
  scaleY: number;
  scaleZ: number;
  fabricType: string;
  drapeNotes: string;
  sourceWorkflow?: string;
  material?: {
    id?: string;
    nameFa: string;
    fabricPreset: FabricPreset;
    baseColorHex: string;
    roughness: number;
    metalness: number;
    sheen: number;
    sheenRoughness: number;
    opacity: number;
    albedoAssetId: string | null;
    normalAssetId: string | null;
    roughnessAssetId: string | null;
    aoAssetId: string | null;
  };
  variants?: Array<{
    id?: string;
    productVariantId: string | null;
    colorName: string;
    colorHex: string;
    meshTargetName?: string | null;
    isDefault: boolean;
    isActive: boolean;
  }>;
  sizes?: Array<{
    id?: string;
    sizeLabel: string;
    bodyType: MannequinBodyType;
    scaleX: number;
    scaleY: number;
    scaleZ: number;
    offsetX: number;
    offsetY: number;
    offsetZ: number;
    fitNotesFa: string;
  }>;
}

export const virtualFittingApi = {
  getProductBundle: (productIdOrSlug: string) =>
    fetch3dJson<Product3dViewBundle>(
      `/api/3d/products/${encodeURIComponent(productIdOrSlug)}`,
    ),

  getShowroomBundle: () =>
    fetch3dJson<{
      enabled: boolean;
      settings: VirtualFittingSettings;
      avatars: Array<VirtualAvatar & { assetUrl: string | null }>;
      garments: HydratedVirtualGarment[];
      products: Product[];
    }>('/api/3d/showroom'),

  getAdminOverview: () =>
    fetch3dJson<Admin3dOverviewResponse>('/api/admin/3d/overview'),

  uploadAsset: (file: File, assetKind: FittingAssetKind) => {
    const form = new FormData();
    form.append('assetKind', assetKind);
    form.append('file', file, file.name);
    return fetch3dJson<{ asset: VirtualFittingAsset & { url: string } }>('/api/admin/3d/upload', {
      method: 'POST',
      body: form,
    });
  },

  saveGarment: (payload: UpsertGarmentPayload) =>
    fetch3dJson<{ garment: HydratedVirtualGarment }>('/api/admin/3d/garments', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteGarment: (garmentId: string) =>
    fetch3dJson<{ ok: boolean }>(`/api/admin/3d/garments/${encodeURIComponent(garmentId)}`, {
      method: 'DELETE',
    }),

  deleteAsset: (assetId: string) =>
    fetch3dJson<{ ok: boolean }>(`/api/admin/3d/assets/${encodeURIComponent(assetId)}`, {
      method: 'DELETE',
    }),

  updateSettings: (patch: Partial<VirtualFittingSettings>) =>
    fetch3dJson<{ settings: VirtualFittingSettings }>('/api/admin/3d/settings', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
};
