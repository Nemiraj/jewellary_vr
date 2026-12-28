'use client';

import { TryOnModal } from '@/components/try-on/TryOnModal';

export default function HomePage() {
  return <TryOnModal isOpen autoStartCamera standalone productName="Aurelia Virtual Try-On" />;
}
