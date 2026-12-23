// The driver's photo, or the first letter of the name while there is none.
import { useState } from 'react';
import { useDriverPhoto } from '@/lib/photo';

export function DriverFace({ driverId, name, size = 56, version, className = '' }: { driverId: string | null | undefined; name: string | null | undefined; size?: number; version?: unknown; className?: string }) {
  const url = useDriverPhoto(driverId, version);
  const [broken, setBroken] = useState<string | null>(null);
  const box = { width: size, height: size };
  return url && url !== broken
    ? <img src={url} alt={`Photo of ${name ?? 'the driver'}`} style={box} onError={() => setBroken(url)} className={`shrink-0 rounded-full object-cover ${className}`} />
    : <span style={{ ...box, fontSize: size * 0.36 }} translate="no" className={`flex shrink-0 items-center justify-center rounded-full bg-[#FACC15] font-display font-bold text-[#0F172A] ${className}`}>{(name ?? '?').trim().charAt(0).toUpperCase() || '?'}</span>;
}
