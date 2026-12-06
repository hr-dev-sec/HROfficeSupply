import React from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useLanguage } from '../../context/LanguageContext';

export interface HubTabItem {
  to: string;
  label: string;
  labelEn: string;
  icon: React.FC<{ className?: string }>;
  badge?: number;
  badgeTone?: 'primary' | 'amber' | 'red';
}

interface ModuleHubTabsProps {
  tabs: HubTabItem[];
  children: React.ReactNode;
}

export const ModuleHubTabs: React.FC<ModuleHubTabsProps> = ({ tabs, children }) => {
  const location = useLocation();
  const navigate = useNavigate();
  const { tr } = useLanguage();

  if (tabs.length <= 1) {
    return <>{children}</>;
  }

  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="no-print flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 border-b border-neutral-200/80 dark:border-neutral-800">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const isActive =
            location.pathname === tab.to || location.pathname.startsWith(`${tab.to}/`);
          const badgeClass =
            tab.badgeTone === 'red'
              ? isActive
                ? 'bg-white/20 text-white'
                : 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300'
              : tab.badgeTone === 'amber'
              ? isActive
                ? 'bg-white/20 text-white'
                : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
              : isActive
              ? 'bg-white/20 text-white'
              : 'bg-neutral-200/80 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300';

          return (
            <button
              key={tab.to}
              type="button"
              onClick={() => {
                if (!isActive) navigate(tab.to);
              }}
              className={`relative inline-flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 min-h-[40px] py-2 sm:py-2.5 rounded-t-xl text-xs sm:text-sm font-semibold whitespace-nowrap transition-colors cursor-pointer shrink-0 ${
                isActive
                  ? 'bg-theme-primary text-white shadow-sm'
                  : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-100 hover:bg-neutral-100/90 dark:hover:bg-neutral-800/60'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span>{tr(tab.label, tab.labelEn)}</span>
              {typeof tab.badge === 'number' && tab.badge > 0 && (
                <span
                  className={`inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-md text-[10px] font-bold font-mono-num ${badgeClass}`}
                >
                  {tab.badge > 99 ? '99+' : tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div>{children}</div>
    </div>
  );
};
