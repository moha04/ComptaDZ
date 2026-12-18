import React from 'react';
import { AlertCircle, CheckCircle2, X } from 'lucide-react';

export interface AppBannerProps {
  banner: {
    type: 'success' | 'error' | 'info';
    message: string;
  } | null;
  onClose: () => void;
}

export const AppBanner: React.FC<AppBannerProps> = ({ banner, onClose }) => {
  if (!banner) return null;

  return (
    <div className="px-4 lg:px-6 pt-3 shrink-0 no-print">
      <div
        className={`flex items-center justify-between gap-3 px-4 py-2.5 rounded-lg border text-xs font-medium ${
          banner.type === 'success'
            ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
            : banner.type === 'error'
            ? 'bg-rose-50 border-rose-200 text-rose-800'
            : 'bg-indigo-50 border-indigo-200 text-indigo-800'
        }`}
      >
        <div className="flex items-center gap-2">
          {banner.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{banner.message}</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 opacity-70 hover:opacity-100"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
