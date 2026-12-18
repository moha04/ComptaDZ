import React from 'react';
import { Menu, Plus } from 'lucide-react';
import { Language } from '../types';
import { tr } from '../utils/i18n';
import { LanguageSelector } from './LanguageSelector';
import { OfflineIndicator, PWAInstallButton } from './PWAInstallButton';

export interface AppHeaderProps {
  lang: Language;
  activeLabel: string;
  onOpenMobileMenu: () => void;
  onLanguageChange: (lang: Language) => void;
  onNewDocumentClick: () => void;
}

export const AppHeader: React.FC<AppHeaderProps> = ({
  lang,
  activeLabel,
  onOpenMobileMenu,
  onLanguageChange,
  onNewDocumentClick,
}) => {
  return (
    <header className="h-14 bg-white border-b border-slate-200 px-4 lg:px-6 flex items-center justify-between gap-4 shrink-0 no-print">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          className="lg:hidden p-1.5 text-slate-600 hover:bg-slate-100 rounded-lg"
          aria-label={tr(lang, 'Ouvrir le menu', 'فتح القائمة', 'Open menu')}
        >
          <Menu className="w-5 h-5" />
        </button>
        <div className="flex items-center gap-2 text-xs truncate">
          <span className="text-slate-400 font-medium hidden sm:inline">ComptaDZ</span>
          <span className="text-slate-300 hidden sm:inline">/</span>
          <span className="font-semibold text-slate-900 truncate">{activeLabel}</span>
        </div>
      </div>

      <div className="flex items-center gap-3 shrink-0">
        <OfflineIndicator lang={lang} />
        <PWAInstallButton lang={lang} />
        <LanguageSelector current={lang} onChange={onLanguageChange} />
        <button
          type="button"
          onClick={onNewDocumentClick}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          {tr(lang, 'Nouvelle Pièce', 'وثيقة جديدة', 'New Document')}
        </button>
      </div>
    </header>
  );
};
