import { Loader2 } from 'lucide-react';

type PageLoaderProps = {
  label?: string;
  className?: string;
};

export default function PageLoader({ label = 'Loading', className = '' }: PageLoaderProps) {
  return (
    <div
      className={`flex min-h-screen flex-col items-center justify-center gap-3 ${className}`}
      role="status"
      aria-label={label}
    >
      <img src="/hostelrr-logo.png" alt="Hostelrr" className="h-16 w-16 object-contain" />
      <Loader2 className="h-7 w-7 animate-spin text-blue-600" aria-hidden="true" />
    </div>
  );
}
