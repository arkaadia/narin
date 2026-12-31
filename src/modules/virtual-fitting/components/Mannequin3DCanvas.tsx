import React, { useEffect, useRef, useState } from 'react';
import {
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  SlidersHorizontal,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useWebGLSupport } from '../hooks/useWebGLSupport.ts';
import type { MannequinBodyType } from '../types/index.ts';
import {
  type CameraPreset,
  type GarmentAppearanceParams,
  type GarmentTransformParams,
  type LightingPreset,
  Narin3dEngine,
} from '../viewer/Narin3dEngine.ts';

interface Mannequin3DCanvasProps {
  mannequinUrl: string | null;
  garmentUrl: string | null;
  bodyType: MannequinBodyType;
  transform: GarmentTransformParams;
  appearance: GarmentAppearanceParams | null;
  backgroundHex?: string;
  lightingPreset?: LightingPreset;
  badgeTitle?: string;
  badgeSubtitle?: string;
  fallbackImageUrl?: string;
  heightClassName?: string;
}

export function Mannequin3DCanvas({
  mannequinUrl,
  garmentUrl,
  bodyType,
  transform,
  appearance,
  backgroundHex = '#F5EFE6',
  lightingPreset = 'atelier_warm',
  badgeTitle,
  badgeSubtitle,
  fallbackImageUrl,
  heightClassName = 'h-[430px] sm:h-[520px]',
}: Mannequin3DCanvasProps) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<Narin3dEngine | null>(null);

  const webgl = useWebGLSupport();
  const [loadingProgress, setLoadingProgress] = useState(0);
  const [loadingStage, setLoadingStage] = useState('در حال راه‌اندازی صحنه سه‌بعدی...');
  const [isReady, setIsReady] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activePreset, setActivePreset] = useState<CameraPreset>('reset');
  const [autoRotate, setAutoRotate] = useState(false);
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Mount Three.js engine once
  useEffect(() => {
    if (!webgl.supported || !canvasHostRef.current) return;
    setErrorMsg(null);
    const engine = new Narin3dEngine(canvasHostRef.current, {
      backgroundHex,
      lightingPreset,
      isSoftwareGl: webgl.isSoftwareGl,
      callbacks: {
        onProgress: (pct, stage) => {
          setLoadingProgress(pct);
          setLoadingStage(stage);
          if (pct < 100) setIsReady(false);
        },
        onError: (msg) => {
          setErrorMsg(msg);
          setIsReady(false);
        },
        onReady: () => {
          setIsReady(true);
          setErrorMsg(null);
        },
      },
    });
    engineRef.current = engine;
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, [webgl.supported, webgl.isSoftwareGl]);

  // Load/reload models when URLs change
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    setIsReady(false);
    setErrorMsg(null);
    engine.loadModels({
      mannequinUrl,
      garmentUrl,
      bodyType,
      transform,
      appearance,
    });
  }, [mannequinUrl, garmentUrl]);

  // Synchronize live body morph
  useEffect(() => {
    engineRef.current?.setBodyType(bodyType, false);
  }, [bodyType]);

  // Synchronize live garment transforms
  useEffect(() => {
    engineRef.current?.setGarmentTransform(transform);
  }, [
    transform.positionX,
    transform.positionY,
    transform.positionZ,
    transform.rotationX,
    transform.rotationY,
    transform.rotationZ,
    transform.scaleX,
    transform.scaleY,
    transform.scaleZ,
  ]);

  // Synchronize live PBR material & variant color
  useEffect(() => {
    if (appearance && engineRef.current) {
      engineRef.current.applyGarmentAppearance(appearance);
    }
  }, [
    appearance?.colorHex,
    appearance?.fabricPreset,
    appearance?.roughness,
    appearance?.metalness,
    appearance?.sheen,
    appearance?.sheenRoughness,
    appearance?.opacity,
    appearance?.albedoUrl,
    appearance?.normalUrl,
    appearance?.roughnessUrl,
    appearance?.aoUrl,
  ]);

  // Synchronize lighting & background
  useEffect(() => {
    engineRef.current?.setBackgroundColor(backgroundHex);
  }, [backgroundHex]);

  useEffect(() => {
    engineRef.current?.setLightingPreset(lightingPreset);
  }, [lightingPreset]);

  // Fullscreen listener
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(document.fullscreenElement === wrapperRef.current);
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const handlePreset = (preset: CameraPreset) => {
    setActivePreset(preset);
    engineRef.current?.setCameraPreset(preset);
  };

  const toggleFullscreen = async () => {
    if (!wrapperRef.current) return;
    try {
      if (document.fullscreenElement === wrapperRef.current) {
        await document.exitFullscreen();
      } else if (wrapperRef.current.requestFullscreen) {
        await wrapperRef.current.requestFullscreen();
      }
    } catch {
      // Ignore fullscreen denial on restricted iframes
    }
  };

  if (!webgl.supported || errorMsg) {
    return (
      <div
        className={`relative rounded-2xl border border-[#E8DFD2] bg-[#FAF7F2] overflow-hidden flex flex-col items-center justify-center p-6 text-center ${heightClassName}`}
      >
        {fallbackImageUrl && (
          <img
            src={fallbackImageUrl}
            alt={badgeTitle || 'تصویر محصول'}
            className="max-h-64 w-auto object-contain rounded-xl mb-4 border border-[#E8DFD2]"
          />
        )}
        <div className="text-sm font-semibold text-[#292524]">
          {!webgl.supported
            ? 'مرورگر شما از نمایش سه‌بعدی WebGL پشتیبانی نمی‌کند'
            : 'خطا در بارگذاری نمایشگر سه‌بعدی'}
        </div>
        <p className="text-xs text-[#78716C] mt-1.5 max-w-md leading-relaxed">
          {errorMsg ||
            'در این دستگاه به‌صورت خودکار تصاویر باکیفیت گالری محصول برای شما نمایش داده می‌شود.'}
        </p>
      </div>
    );
  }

  return (
    <div
      ref={wrapperRef}
      className={`relative rounded-2xl border border-[#E8DFD2] bg-[#F5EFE6] overflow-hidden select-none ${
        isFullscreen ? 'h-screen w-screen rounded-none border-0' : heightClassName
      }`}
    >
      {/* Dedicated Empty WebGL Host */}
      <div ref={canvasHostRef} className="w-full h-full cursor-grab active:cursor-grabbing" />

      {/* Top-Right Compact Corner Title */}
      {(badgeTitle || badgeSubtitle) && (
        <div className="pointer-events-none absolute top-3.5 right-3.5 bg-[#FAF7F2]/92 border border-[#E8DFD2] rounded-xl px-3.5 py-2 max-w-[230px]">
          {badgeTitle && <div className="text-xs font-bold text-[#292524] truncate">{badgeTitle}</div>}
          {badgeSubtitle && (
            <div className="text-[11px] text-[#78716C] truncate mt-0.5">{badgeSubtitle}</div>
          )}
        </div>
      )}

      {/* Top-Left Fullscreen & Dock Collapse */}
      <div className="absolute top-3.5 left-3.5 flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => setDockCollapsed((c) => !c)}
          aria-label="نمایش یا مخفی‌سازی نوار کنترل دوربین"
          className="p-2 bg-[#FAF7F2]/92 hover:bg-white border border-[#E8DFD2] rounded-lg text-[#292524] transition-colors cursor-pointer"
          title="کنترل‌های دوربین"
        >
          <SlidersHorizontal className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={toggleFullscreen}
          aria-label={isFullscreen ? 'خروج از تمام‌صفحه' : 'نمایش تمام‌صفحه'}
          className="p-2 bg-[#FAF7F2]/92 hover:bg-white border border-[#E8DFD2] rounded-lg text-[#292524] transition-colors cursor-pointer"
          title={isFullscreen ? 'بستن تمام‌صفحه' : 'تمام‌صفحه'}
        >
          {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
        </button>
      </div>

      {/* Loading Progress Overlay */}
      {!isReady && (
        <div className="pointer-events-none absolute inset-0 bg-[#F5EFE6]/85 flex flex-col items-center justify-center p-6 text-center">
          <div className="w-56 bg-[#E8DFD2] h-1.5 rounded-full overflow-hidden mb-3">
            <div
              className="bg-[#292524] h-full transition-all duration-200"
              style={{ width: `${Math.max(12, loadingProgress)}%` }}
            />
          </div>
          <div className="text-xs font-semibold text-[#292524]">{loadingStage}</div>
          <div className="text-[11px] text-[#78716C] mt-1">
            با کشیدن ماوس یا لمس، مانکن را ۳۶۰ درجه بچرخانید
          </div>
        </div>
      )}

      {/* Single Bottom-Center Camera & Orbit Control Dock */}
      {!dockCollapsed && (
        <div className="absolute bottom-2.5 sm:bottom-3.5 left-1/2 -translate-x-1/2 bg-[#FAF7F2]/94 border border-[#E8DFD2] rounded-xl px-1.5 sm:px-2.5 py-1 sm:py-1.5 flex flex-wrap items-center justify-center gap-0.5 sm:gap-1 w-[95%] sm:w-auto max-w-[96%]">
          {(
            [
              ['front', 'روبه‌رو'],
              ['three_quarter', 'سه‌رخ'],
              ['left', 'پهلوی چپ'],
              ['right', 'پهلوی راست'],
              ['back', 'پشت'],
            ] as Array<[CameraPreset, string]>
          ).map(([preset, label]) => (
            <button
              key={preset}
              type="button"
              onClick={() => handlePreset(preset)}
              className={`px-2 sm:px-2.5 py-1 text-[10px] sm:text-[11px] font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                activePreset === preset
                  ? 'bg-[#292524] text-white'
                  : 'text-[#57534E] hover:bg-[#EFE8DC]'
              }`}
            >
              {label}
            </button>
          ))}

          <span className="hidden sm:inline-block h-4 w-px bg-[#E8DFD2] mx-0.5" aria-hidden="true" />

          <button
            type="button"
            onClick={() => engineRef.current?.zoomBy(0.84)}
            aria-label="بزرگنمایی"
            className="p-1.5 text-[#57534E] hover:text-[#292524] hover:bg-[#EFE8DC] rounded-lg cursor-pointer"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => engineRef.current?.zoomBy(1.18)}
            aria-label="کوچک‌نمایی"
            className="p-1.5 text-[#57534E] hover:text-[#292524] hover:bg-[#EFE8DC] rounded-lg cursor-pointer"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              const next = !autoRotate;
              setAutoRotate(next);
              engineRef.current?.setAutoRotate(next);
            }}
            aria-label="چرخش خودکار"
            className={`p-1.5 rounded-lg cursor-pointer ${
              autoRotate ? 'bg-[#C89B9B]/30 text-[#292524]' : 'text-[#57534E] hover:bg-[#EFE8DC]'
            }`}
            title={autoRotate ? 'توقف چرخش خودکار' : 'چرخش ۳۶۰ درجه خودکار'}
          >
            {autoRotate ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => {
              setAutoRotate(false);
              engineRef.current?.setAutoRotate(false);
              handlePreset('reset');
            }}
            aria-label="بازنشانی دوربین"
            className="p-1.5 text-[#57534E] hover:text-[#292524] hover:bg-[#EFE8DC] rounded-lg cursor-pointer"
            title="بازنشانی زاویه دوربین"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
