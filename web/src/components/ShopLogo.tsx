// The logo of a business in a circle, with its discount hanging below, everywhere the same.
import { ServiceArt, type ArtName } from '@/components/ServiceArt';
import { mediaUrl, type VendorCategory } from '@/lib/partners';

export const ART_OF: Record<VendorCategory, ArtName> = { restaurant: 'plate', bakery: 'bread', supermarket: 'basket', grocery: 'basket', pharmacy: 'pharma', bar: 'drinks', forwarder: 'parcel', other: 'shops' };
export function ShopLogo({ shop, size = 64, off = 0, closed = false }: { shop: { logo_path: string | null; category: VendorCategory }; size?: number; off?: number; closed?: boolean }) {
  return (
    <span className="relative inline-flex shrink-0" style={{ width: size, height: size }}>
      <span className={`flex h-full w-full items-center justify-center overflow-hidden rounded-full bg-gradient-to-b from-white to-[#F6F3EA] ${off > 0 ? 'shadow-[0_0_0_1.5px_#B4532A]' : 'shadow-[0_0_0_1px_#ECE8DD]'} ${closed ? 'opacity-55 grayscale' : ''}`}>
        {shop.logo_path ? <img src={mediaUrl(shop.logo_path) ?? ''} alt="" loading="lazy" className="h-full w-full object-cover" /> : <ServiceArt name={ART_OF[shop.category]} width={size * 0.56} />}
      </span>
      {off > 0 && <span className="absolute -bottom-1.5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full border-2 border-white bg-[#B4532A] px-1.5 text-[11px] font-bold leading-[17px] text-white"><span className="sr-only">Discount</span> <span translate="no">−{off} %</span></span>}
    </span>
  );
}
