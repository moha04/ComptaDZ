import React from 'react';
import { Building2, LogOut, LucideIcon, X } from 'lucide-react';
import { CompanyInfo, Language, User } from '../types';
import { tr } from '../utils/i18n';

export interface NavItemConfig {
  id: string;
  label: string;
  icon: LucideIcon;
  count?: number;
}

export interface AppSidebarProps {
  lang: Language;
  isRTL: boolean;
  company: CompanyInfo;
  user: User;
  navItems: NavItemConfig[];
  activeTab: string;
  justifiedEntriesCount: number;
  totalEntriesCount: number;
  verifiedDocsCount: number;
  totalDocsCount: number;
  logoutLabel: string;
  isMobileSidebarOpen: boolean;
  onSelectTab: (tabId: string) => void;
  onCloseMobileSidebar: () => void;
  onLogout: () => void;
}

export const AppSidebar: React.FC<AppSidebarProps> = ({
  lang,
  isRTL,
  company,
  user,
  navItems,
  activeTab,
  justifiedEntriesCount,
  totalEntriesCount,
  verifiedDocsCount,
  totalDocsCount,
  logoutLabel,
  isMobileSidebarOpen,
  onSelectTab,
  onCloseMobileSidebar,
  onLogout,
}) => {
  return (
    <>
      {/* Desktop Left Sidebar */}
      <aside className="hidden lg:flex w-64 bg-slate-900 text-slate-100 flex-col shrink-0 border-r border-slate-800 no-print">
        <div className="h-14 px-5 flex items-center justify-between border-b border-slate-800 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-lg bg-indigo-600 flex items-center justify-center text-xs font-bold text-white">
              DZ
            </div>
            <span className="text-sm font-bold tracking-tight text-white whitespace-nowrap">
              ComptaDZ SCF
            </span>
          </div>
        </div>

        <div className="px-4 py-3 border-b border-slate-800 text-xs space-y-0.5">
          <div className="flex items-center gap-1.5 text-slate-300 font-medium truncate">
            <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <span className="truncate">{company.name}</span>
          </div>
          <div className={`text-[11px] text-slate-400 font-mono ${isRTL ? 'pr-5' : 'pl-5'}`}>
            {tr(lang, 'Exercice', 'السنة المالية', 'FY')} {company.fiscalYear} · NIF {company.nif.slice(0, 8)}...
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {navItems.map((item, idx) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                title={`Alt+${idx + 1}`}
                className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  isActive
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {typeof item.count === 'number' && (
                  <span
                    className={`font-mono tabular-nums text-[11px] ${
                      isActive ? 'text-indigo-100' : 'text-slate-400'
                    }`}
                  >
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-800 space-y-2.5 shrink-0">
          <div className="px-2 py-1.5 rounded-lg bg-slate-800/70 text-[11px] text-slate-300 space-y-1">
            <div className="flex justify-between">
              <span className="text-slate-400">{tr(lang, 'Justificatifs', 'الوثائق الثبوتية', 'Supporting Docs')}</span>
              <span className="font-mono tabular-nums font-semibold">
                {justifiedEntriesCount}/{totalEntriesCount}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">{tr(lang, 'Pièces vérifiées', 'الوثائق المؤكدة', 'Verified Docs')}</span>
              <span className="font-mono tabular-nums font-semibold text-emerald-400">
                {verifiedDocsCount}/{totalDocsCount}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onLogout}
            className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-300 hover:text-rose-300 hover:bg-slate-800 rounded-lg transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            {logoutLabel} ({user.username})
          </button>
        </div>
      </aside>

      {/* Mobile Sidebar Drawer */}
      {isMobileSidebarOpen && (
        <div
          className="fixed inset-0 bg-slate-900/50 z-50 lg:hidden"
          onClick={onCloseMobileSidebar}
        >
          <div
            className="w-68 h-full bg-slate-900 text-white p-4 flex flex-col gap-2"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <span className="font-bold text-sm">ComptaDZ SCF</span>
              <button
                type="button"
                onClick={onCloseMobileSidebar}
                className="p-1.5 text-slate-400"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onSelectTab(item.id);
                    onCloseMobileSidebar();
                  }}
                  className={`flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-xs font-medium ${
                    activeTab === item.id ? 'bg-indigo-600 text-white' : 'text-slate-300'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  {item.label}
                </button>
              );
            })}
            <button
              type="button"
              onClick={onLogout}
              className="mt-auto flex items-center gap-2 px-3 py-2.5 text-xs font-medium text-rose-300"
            >
              <LogOut className="w-4 h-4" />
              {logoutLabel}
            </button>
          </div>
        </div>
      )}
    </>
  );
};
