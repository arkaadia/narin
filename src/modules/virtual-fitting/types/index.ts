export type MannequinBodyType = 'slim' | 'regular' | 'curvy' | 'plus_size';

export type GarmentPreparationStatus =
  | 'no_3d_model'
  | 'pending_preparation'
  | 'ready_for_review'
  | 'approved'
  | 'published'
  | 'error';

export type FittingAssetKind =
  | 'mannequin_glb'
  | 'garment_glb'
  | 'texture_albedo'
  | 'texture_normal'
  | 'texture_roughness'
  | 'texture_ao'
  | 'pattern_ref';

export type FabricPreset = 'silk' | 'lace' | 'cotton' | 'satin' | 'modal' | 'mesh';

export interface VirtualFittingAsset {
  id: string;
  assetKind: FittingAssetKind;
  originalFilename: string;
  storageKey: string;
  mimeType: string;
  fileSizeBytes: number;
  sha256: string;
  glbVersion: number | null;
  meshCount: number;
  triangleCount: number;
  morphTargets: string[];
  uploadedById: string | null;
  createdAt: string;
}

export interface VirtualAvatar {
  id: string;
  slug: string;
  nameFa: string;
  nameEn: string;
  description: string;
  defaultBodyType: MannequinBodyType;
  supportedBodyTypes: MannequinBodyType[];
  morphTargetNames: Record<MannequinBodyType, string>;
  baseAssetId: string | null;
  defaultSkinHex: string;
  heightCm: number;
  isDefault: boolean;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface GarmentMaterialRecord {
  id: string;
  garmentId: string;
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
  createdAt: string;
}

export interface GarmentVariantMapping {
  id: string;
  garmentId: string;
  productVariantId: string | null;
  colorName: string;
  colorHex: string;
  materialId: string | null;
  meshTargetName: string | null;
  isDefault: boolean;
  isActive: boolean;
}

export interface GarmentSizeProfile {
  id: string;
  garmentId: string;
  sizeLabel: string;
  bodyType: MannequinBodyType;
  scaleX: number;
  scaleY: number;
  scaleZ: number;
  offsetX: number;
  offsetY: number;
  offsetZ: number;
  fitNotesFa: string;
}

export interface VirtualGarment {
  id: string;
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
  sourceWorkflow: string;
  validationError: string | null;
  assetVersion: number;
  createdAt: string;
  updatedAt: string;
}

export interface VirtualFittingSettings {
  id: string;
  enable3dStorefront: boolean;
  defaultAvatarId: string | null;
  defaultBodyType: MannequinBodyType;
  studioLightingPreset: 'atelier_warm' | 'daylight_soft' | 'editorial_contrast';
  backgroundHex: string;
  maxGlbSizeMb: number;
  allowMobile3d: boolean;
  updatedAt: string;
}

export interface HydratedVirtualGarment extends VirtualGarment {
  glbAsset: VirtualFittingAsset | null;
  glbUrl: string | null;
  avatar: VirtualAvatar | null;
  avatarUrl: string | null;
  materials: GarmentMaterialRecord[];
  textureUrls: Record<string, string>;
  variants: GarmentVariantMapping[];
  sizes: GarmentSizeProfile[];
}

export interface Product3dViewBundle {
  enabled: boolean;
  settings: VirtualFittingSettings;
  avatars: Array<VirtualAvatar & { assetUrl: string | null }>;
  garment: HydratedVirtualGarment | null;
}
