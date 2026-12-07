'use client';

import React from 'react';
import {
  Users,
  Network,
  Clock,
  Calendar,
  Mic,
  MessageSquare,
  Workflow,
  BarChart3,
  Database,
  Sliders,
  LogOut,
  Layers,
  FolderKanban,
  Bot,
  Globe,
  Zap,
} from 'lucide-react';

export type ActiveTab =
  | 'contacts'
  | 'graph'
  | 'followup'
  | 'roadshows'
  | 'social-calendar'
  | 'meetings'
  | 'whatsapp'
  | 'ghl'
  | 'workflows'
  | 'hermes-agent'
  | 'kaizen-radar'
  | 'media-drive'
  | 'analytics'
  | 'users'
  | 'backups'
  | 'settings';

interface SidebarProps {
  activeTab: ActiveTab;
  setActiveTab: (tab: ActiveTab) => void;
  contactCount: number;
  onLogout?: () => void;
  brandName?: string;
  brandLogo?: string;
  selectedTenant?: any;
  isOpen?: boolean;
  onClose?: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  setActiveTab,
  contactCount,
  onLogout,
  brandName = 'Copper Giant Resources Corp.',
  brandLogo,
  isOpen = false,
  onClose,
}) => {
  const currentLogo = brandLogo || '/logo.webp';
  const menuItems = [
    { id: 'contacts' as ActiveTab, label: 'Contactos 360°', icon: Users, badge: contactCount },
    { id: 'graph' as ActiveTab, label: 'Grafo de Red', icon: Network, highlight: true },
    { id: 'followup' as ActiveTab, label: 'Pipeline', icon: Clock },
    { id: 'hermes-agent' as ActiveTab, label: 'El Olimpo AI', icon: Bot, badge: 'Olimpo', highlight: true },
    { id: 'roadshows' as ActiveTab, label: 'Roadshows', icon: Calendar, badge: 'Events' },
    { id: 'social-calendar' as ActiveTab, label: 'Calendario Social', icon: Calendar, badge: 'IR' },
    { id: 'meetings' as ActiveTab, label: 'Reuniones IA', icon: Mic },
    { id: 'whatsapp' as ActiveTab, label: 'WhatsApp', icon: MessageSquare, badge: 'En Línea' },
    { id: 'ghl' as ActiveTab, label: 'GoHighLevel', icon: Zap, badge: 'Live', highlight: true },
    { id: 'workflows' as ActiveTab, label: 'Automatizaciones', icon: Workflow },
    { id: 'media-drive' as ActiveTab, label: 'Drive IA', icon: FolderKanban, badge: 'Drive' },
    { id: 'users' as ActiveTab, label: 'Usuarios y Roles', icon: Users, badge: 'RBAC' },
    { id: 'backups' as ActiveTab, label: 'Backups BD', icon: Database, badge: 'Auto' },
    { id: 'analytics' as ActiveTab, label: 'Analítica IR', icon: BarChart3 },
    { id: 'kaizen-radar' as ActiveTab, label: 'Kaizen SEO/GEO', icon: Globe, badge: 'GEO', highlight: true },
    { id: 'settings' as ActiveTab, label: 'Marca y Tema', icon: Sliders },
  ];

  return (
    <>
      {isOpen && (
        <div
          onClick={onClose}
          className="fixed inset-0 bg-black/60 backdrop-blur-xs z-40 lg:hidden"
        />
      )}
      <aside
        className={`w-64 h-screen fixed top-0 left-0 bg-[#1C1B1B] border-r border-white/10 flex flex-col justify-between p-4 z-50 shrink-0 select-none transition-transform duration-200 ${
          isOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
      {/* Top Header & Official Company Logo */}
      <div className="space-y-4">
        <div className="flex items-center gap-3 px-2 py-2 border-b border-white/10 group relative">
          <input
            type="file"
            id="sidebar-logo-file-input"
            accept="image/*"
            className="hidden"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              const formData = new FormData();
              formData.append('file', file);
              try {
                const res = await fetch('/api/admin/tenants/upload-logo', {
                  method: 'POST',
                  body: formData,
                });
                const data = await res.json();
                if (data.success && data.logoUrl) {
                  localStorage.setItem('crm_brand_logo', data.logoUrl);
                  window.location.reload();
                } else {
                  alert(data.error || 'Error al subir el logo');
                }
              } catch (err) {
                alert('Error al conectar con el servidor.');
              }
            }}
          />
          <div
            className="flex items-center gap-2.5 cursor-pointer p-1 rounded-sm hover:bg-white/[0.06] transition-all duration-150 w-full min-w-0"
            onClick={() => document.getElementById('sidebar-logo-file-input')?.click()}
            title="Haz clic para cambiar el logo corporativo"
          >
            <img
              src="/logo.svg"
              alt="Brand Logo"
              className="h-8 w-auto object-contain transition-transform duration-200 hover:scale-105 shrink-0"
            />
            <div className="flex flex-col min-w-0 flex-1">
              <span className="text-[11px] font-bold text-white uppercase tracking-wider leading-tight">
                {brandName}
              </span>
              <span className="text-[10px] font-mono text-[var(--accent-primary)] font-semibold uppercase tracking-widest leading-none mt-0.5">
                CORE CRM v2.1
              </span>
            </div>
          </div>
        </div>

        {/* Navigation Items List with Overlap Prevention & Dynamic Brand Accents */}
        <nav className="space-y-1 overflow-y-auto max-h-[calc(100vh-180px)] pr-1">
          {menuItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;

            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-sm text-sm transition-all duration-200 ease-out cursor-pointer text-left ${
                  isActive
                    ? 'active-tab-glow font-semibold'
                    : 'text-neutral-300 hover:bg-white/[0.06] hover:text-white hover:translate-x-1 border-l-2 border-transparent font-medium'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0 flex-1 mr-2">
                  <Icon
                    className={`w-4 h-4 shrink-0 transition-colors ${
                      isActive ? 'text-[var(--accent-primary)]' : 'text-neutral-500 group-hover:text-white'
                    }`}
                  />
                  <span className="truncate">{item.label}</span>
                </div>

                {item.badge !== undefined && (
                  <span
                    className={`px-2 py-0.5 rounded-full font-mono text-[11px] font-semibold uppercase tracking-wider shrink-0 ml-auto ${
                      isActive
                        ? 'bg-[var(--accent-primary-subtle)] text-[var(--accent-primary)] border border-[var(--accent-primary)]/30'
                        : 'bg-white/5 border border-white/10 text-neutral-300'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Bottom User Actions Footer */}
      <div className="pt-3 border-t border-white/10 space-y-2">
        {onLogout && (
          <button
            onClick={onLogout}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-sm border border-white/10 bg-white/[0.03] hover:bg-white/[0.08] hover:border-white/20 active:scale-[0.97] text-neutral-300 text-xs font-medium transition-all duration-150 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Cerrar Sesión Segura</span>
          </button>
        )}
        <div className="text-[10px] font-mono text-neutral-500 text-center tracking-wider uppercase truncate">
          POWERED BY I2 SERVICES S.A.S.
        </div>
      </div>
    </aside>
    </>
  );
};
