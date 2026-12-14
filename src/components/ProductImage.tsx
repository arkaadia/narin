import { useState } from 'react';
import { isSafeUrl } from '../lib/formatters.ts';

interface ProductImageProps {
  src?: string;
  alt: string;
  className?: string;
}

export function ProductImage({ src, alt, className = '' }: ProductImageProps) {
  const [failed, setFailed] = useState(false);

  if (!src || !isSafeUrl(src) || failed) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-[#EFE8DC] text-[#78716C] p-6 text-center select-none ${className}`}
        role="img"
        aria-label={alt}
      >
        <span className="font-editorial text-2xl tracking-wider text-[#292524]/60 mb-1">NARIN</span>
        <span className="text-xs leading-relaxed max-w-[18ch]">{alt}</span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
      loading="lazy"
    />
  );
}
