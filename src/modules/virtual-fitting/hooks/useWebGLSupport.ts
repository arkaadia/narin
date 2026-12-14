import { useMemo } from 'react';

export interface WebGLSupportReport {
  supported: boolean;
  isSoftwareGl: boolean;
  rendererLabel: string;
}

export function detectWebGLSupport(): WebGLSupportReport {
  if (typeof document === 'undefined') {
    return { supported: false, isSoftwareGl: false, rendererLabel: '' };
  }
  const canvas = document.createElement('canvas');
  try {
    const gl =
      (canvas.getContext('webgl2', { antialias: false }) as WebGL2RenderingContext | null) ||
      (canvas.getContext('webgl', { antialias: false }) as WebGLRenderingContext | null) ||
      (canvas.getContext('experimental-webgl') as WebGLRenderingContext | null);
    if (!gl) {
      return { supported: false, isSoftwareGl: false, rendererLabel: '' };
    }
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const rendererLabel = dbg
      ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '')
      : String(gl.getParameter(gl.RENDERER) || '');
    const isSoftwareGl = /SwiftShader|llvmpipe|Software|Mesa Offscreen/i.test(rendererLabel);

    const loseExt = gl.getExtension('WEBGL_lose_context');
    if (loseExt) loseExt.loseContext();

    return { supported: true, isSoftwareGl, rendererLabel };
  } catch {
    return { supported: false, isSoftwareGl: false, rendererLabel: '' };
  }
}

export function useWebGLSupport(): WebGLSupportReport {
  return useMemo(() => detectWebGLSupport(), []);
}
