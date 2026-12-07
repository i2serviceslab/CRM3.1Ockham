'use client';

import React, { useState, useEffect } from 'react';
import dynamic from 'next/dynamic';
import { Contact } from '@/types/crm';
import { OUTCROP_TAGS } from '@/lib/constants';
import { Navbar } from '@/components/layout/Navbar';
import { Sidebar, ActiveTab } from '@/components/layout/Sidebar';
import { MagicLogin } from '@/components/auth/MagicLogin';
import { ConcaveCard } from '@/components/ui/ConcaveCard';
import { DailyScheduleWidget } from '@/components/ui/DailyScheduleWidget';
const WhatsAppOtpLogin = dynamic(() => import('@/components/auth/WhatsAppOtpLogin'), { ssr: false });
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import { FinancialTickerWidget } from '@/components/analytics/FinancialTickerWidget';
import { initTheme } from '@/lib/themeEngine';

const Contact360View = dynamic(() => import('@/components/contacts/Contact360View').then(m => m.Contact360View), { ssr: false });
const ContactModal = dynamic(() => import('@/components/contacts/ContactModal').then(m => m.ContactModal), { ssr: false });
const VoiceNoteRecorder = dynamic(() => import('@/components/contacts/VoiceNoteRecorder').then(m => m.VoiceNoteRecorder), { ssr: false });
const MeetingRecorder = dynamic(() => import('@/components/meetings/MeetingRecorder').then(m => m.MeetingRecorder), { ssr: false });
const ContactGraphView = dynamic(() => import('@/components/graph/ContactGraphView').then(m => m.ContactGraphView), { ssr: false });
const KanbanPipeline = dynamic(() => import('@/components/pipeline/KanbanPipeline').then(m => m.KanbanPipeline), { ssr: false });
const WorkflowsManager = dynamic(() => import('@/components/workflows/WorkflowsManager').then(m => m.WorkflowsManager), { ssr: false });
const WhatsAppManager = dynamic(() => import('@/components/whatsapp/WhatsAppManager').then(m => m.WhatsAppManager), { ssr: false });
const ThemeCustomizer = dynamic(() => import('@/components/settings/ThemeCustomizer').then(m => m.ThemeCustomizer), { ssr: false });
const IRMetricsDashboard = dynamic(() => import('@/components/analytics/IRMetricsDashboard').then(m => m.IRMetricsDashboard), { ssr: false });
const KaizenWebIntelligence = dynamic(() => import('@/components/analytics/KaizenWebIntelligence').then(m => m.KaizenWebIntelligence), { ssr: false });
const RoadshowManager = dynamic(() => import('@/components/roadshows/RoadshowManager').then(m => m.RoadshowManager), { ssr: false });
const SocialCalendarManager = dynamic(() => import('@/components/social/SocialCalendarManager').then(m => m.SocialCalendarManager), { ssr: false });
const RealWebRtcRoom = dynamic(() => import('@/components/video/RealWebRtcRoom'), { ssr: false });
const UserRoleManager = dynamic(() => import('@/components/users/UserRoleManager'), { ssr: false });
const BackupManager = dynamic(() => import('@/components/admin/BackupManager'), { ssr: false });
const ImportCSVModal = dynamic(() => import('@/components/contacts/ImportCSVModal').then(m => m.ImportCSVModal), { ssr: false });
const DuplicateMergeModal = dynamic(() => import('@/components/contacts/DuplicateMergeModal').then(m => m.DuplicateMergeModal), { ssr: false });
const CommandPalette = dynamic(() => import('@/components/ui/CommandPalette').then(m => m.CommandPalette), { ssr: false });
const MediaDriveManager = dynamic(() => import('@/components/drive/MediaDriveManager').then(m => m.MediaDriveManager), { ssr: false });
const HermesAgentStudio = dynamic(() => import('@/components/hermes/HermesAgentStudio').then(m => m.HermesAgentStudio), { ssr: false });
const GhlDashboard = dynamic(() => import('@/components/ghl/GhlDashboard'), { ssr: false });

import {
  Plus,
  ArrowUpRight,
  TrendingUp,
  ShieldCheck,
  BarChart3,
  Clock,
  Calendar,
  Video,
  Flame,
  Mail,
  CheckCircle2,
  Search,
  ChevronDown,
  Download,
  Upload,
  LayoutGrid,
  List,
  Table,
} from 'lucide-react';

export default function Home() {
  const [user, setUser] = useState<any>(null);
  const [authChecking, setAuthChecking] = useState(true);

  // State Initialization with LocalStorage Persistence for seamless page reloads
  const [activeTabState, setActiveTabState] = useState<ActiveTab>('contacts');
  const [contactViewMode, setContactViewMode] = useState<'grid' | 'list' | 'table'>('grid');

  // ActiveTab Setter with Persistence
  const setActiveTab = (tab: ActiveTab) => {
    setActiveTabState(tab);
    try {
      localStorage.setItem('crm_active_tab', tab);
    } catch (e) {}
  };

  const activeTab = activeTabState;

  useEffect(() => {
    // Initialize theme Engine
    initTheme();

    try {
      const savedTab = localStorage.getItem('crm_active_tab') as string | null;
      if (savedTab && savedTab !== 'syndicates') setActiveTabState(savedTab as ActiveTab);
      const savedLists = localStorage.getItem('crm_smart_lists');
      if (savedLists) setSmartLists(JSON.parse(savedLists));
    } catch (e) {}

    fetch('/api/auth/me')
      .then((r) => r.json())
      .then((data) => {
        if (data.authenticated && data.user) {
          setUser(data.user);
        }
      })
      .catch(() => setUser(null))
      .finally(() => setAuthChecking(false));
  }, []);

  const [contacts, setContacts] = useState<Contact[]>([]);
  const [totalContacts, setTotalContacts] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [showDuplicateModal, setShowDuplicateModal] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [smartLists, setSmartLists] = useState<Array<{ id: string; name: string; searchTerm: string; selectedType: string; selectedStage: string; selectedSource: string }>>([]);
  const [visibleLimit, setVisibleLimit] = useState<number>(60);

  // Filters
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedType, setSelectedType] = useState('ALL');
  const [selectedStage, setSelectedStage] = useState('ALL');
  const [selectedSource, setSelectedSource] = useState('ALL');

  const [showOtpLoginModal, setShowOtpLoginModal] = useState(false);
  const [showSetupWizard, setShowSetupWizard] = useState(false);

  // Modals
  const [selectedContact360, setSelectedContact360] = useState<Contact | null>(null);
  const [showAddContactModal, setShowAddContactModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [showVideoModal, setShowVideoModal] = useState(false);
  const [showAgendaModal, setShowAgendaModal] = useState(false);
  const [icalUrl, setIcalUrl] = useState('');

  // Branding: Fixed to Copper Giant Resources Corp.
  const [brandName, setBrandName] = useState('Copper Giant Resources Corp.');
  const [brandLogo, setBrandLogo] = useState('/logo.webp');
  const [primaryColor, setPrimaryColor] = useState('#FF002C');
  const [accentPurple, setAccentPurple] = useState('#a9aeb2');

  const [upcomingEvents, setUpcomingEvents] = useState<any[]>([]);

  useEffect(() => {
    if (!user) return;
    fetch('/api/calendar/events')
      .then((r) => r.json())
      .then((data) => {
        if (data.success) setUpcomingEvents((data.events || []).slice(0, 3));
      })
      .catch(() => {});
  }, [user]);

  useEffect(() => {
    if (!user) return;
    const delay = searchTerm ? 250 : 0;
    const debounceTimer = setTimeout(() => {
      fetchContacts();
    }, delay);
    // Background Synchronization (180s interval, visible tab only) to keep VPS CPU low
    const syncInterval = setInterval(() => {
      if (typeof document === 'undefined' || !document.hidden) {
        fetchContacts(true);
      }
    }, 180000);
    return () => {
      clearTimeout(debounceTimer);
      clearInterval(syncInterval);
    };
  }, [user, searchTerm, selectedType, selectedStage, selectedSource]);

  const fetchContacts = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const query = new URLSearchParams();
      if (searchTerm) query.append('search', searchTerm);
      
      if (selectedType && selectedType !== 'ALL') {
        if (selectedType === 'Hot Client' || selectedType === 'Great Interest') {
          query.append('interestLevel', 'High');
        } else if (selectedType === 'Medium Interest') {
          query.append('interestLevel', 'Medium');
        } else if (selectedType === 'Low Interest') {
          query.append('interestLevel', 'Low');
        } else {
          query.append('investorType', selectedType);
        }
      }
      
      if (selectedStage !== 'ALL') query.append('stage', selectedStage);
      if (selectedSource !== 'ALL') query.append('source', selectedSource);
      query.append('limit', String(Math.max(120, visibleLimit)));

      const res = await fetch(`/api/contacts?${query.toString()}`);
      const data = await res.json();
      if (data.success) {
        setContacts(data.contacts);
        setTotalContacts(typeof data.total === 'number' ? data.total : data.contacts.length);
      }
    } catch (e) {
      console.error(e);
    } finally {
      if (!silent) setLoading(false);
    }
  };

  const handleExportCSV = () => {
    if (contacts.length === 0) {
      alert('No hay contactos en la lista para exportar.');
      return;
    }
    const headers = ['ID', 'Nombre', 'Empresa', 'Cargo', 'Email', 'Telefono', 'WhatsApp', 'Ubicacion', 'Etapa', 'Nivel Interes', 'Fuente', 'Lead Score', 'Fecha Creado'];
    const rows = contacts.map(c => [
      `"${c.id}"`,
      `"${(c.name || '').replace(/"/g, '""')}"`,
      `"${(c.company || '').replace(/"/g, '""')}"`,
      `"${(c.title || '').replace(/"/g, '""')}"`,
      `"${(c.email || '').replace(/"/g, '""')}"`,
      `"${(c.phone || '').replace(/"/g, '""')}"`,
      `"${(c.whatsapp || '').replace(/"/g, '""')}"`,
      `"${(c.location || '').replace(/"/g, '""')}"`,
      `"${(c.stage || '').replace(/"/g, '""')}"`,
      `"${(c.interestLevel || '').replace(/"/g, '""')}"`,
      `"${(c.source || '').replace(/"/g, '""')}"`,
      c.leadScore || 0,
      `"${new Date(c.createdAt).toLocaleDateString('es-CO')}"`,
    ]);

    const csvContent = 'data:text/csv;charset=utf-8,\uFEFF' + [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `contactos_coppergiant_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  if (authChecking) {
    return (
      <div className="min-h-screen bg-[#07080c] flex items-center justify-center text-slate-400 text-xs font-bold uppercase tracking-widest">
        Verificando sesión...
      </div>
    );
  }

  if (!user) {
    return (
      <MagicLogin
        onLoginSuccess={(usr) => {
          setUser(usr);
        }}
        brandName={brandName}
      />
    );
  }

  const handleLogout = async () => {
    try {
      await fetch('/api/auth/me', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'LOGOUT' }),
      });
    } catch (e) {}
    setUser(null);
    window.location.href = '/';
  };

  return (
    <div
      style={{ backgroundColor: 'var(--bg-main)' }}
      className="min-h-screen text-slate-100 flex relative font-['Urbanist'] tracking-tight selection:bg-[#FF0015] selection:text-white transition-colors duration-200"
    >
      {/* Left Sidebar Menu (Drawer on <lg, fixed on lg+) */}
      <Sidebar
        activeTab={activeTab}
        setActiveTab={(t) => {
          setActiveTab(t);
          setMobileMenuOpen(false);
        }}
        contactCount={totalContacts || contacts.length}
        onLogout={handleLogout}
        brandName={brandName}
        brandLogo={brandLogo}
        isOpen={mobileMenuOpen}
        onClose={() => setMobileMenuOpen(false)}
      />

      {/* Right Column Workspace */}
      <div className="flex-1 lg:ml-64 w-full lg:w-[calc(100%-16rem)] flex flex-col min-h-screen relative z-10">
        {/* Top Header Navbar */}
        <Navbar
          user={user}
          onLogout={handleLogout}
          brandName={brandName}
          brandLogo={brandLogo}
          onOpenThemeSettings={() => setActiveTab('settings')}
          onOpenVideoCall={() => setShowVideoModal(true)}
          onOpenAgenda={() => setShowAgendaModal(true)}
          onOpenLogin={() => setShowOtpLoginModal(true)}
          onToggleSidebar={() => setMobileMenuOpen((v) => !v)}
          searchTerm={searchTerm}
          setSearchTerm={setSearchTerm}
          totalContacts={totalContacts || contacts.length}
          upcomingEvents={upcomingEvents}
        />

        {/* Main Content Area */}
        <main className="flex-1 w-full bg-[#131313] px-4 sm:px-6 lg:px-8 py-6 space-y-8 overflow-x-hidden text-[#E5E2E1]">
          {activeTab === 'contacts' && (
            <ErrorBoundary>
            <div className="space-y-6">

              {/* DORMANT KEY INVESTOR ALERTS BANNER */}
              {contacts.filter(c => (c.leadScore || 0) >= 75 || (c.investorType || '').toLowerCase().includes('family office')).length > 0 && (
                <div className="p-4 rounded-sm bg-[#1C1B1B] border border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-none animate-fadeIn">
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-sm bg-[var(--accent-primary-subtle)] text-[var(--accent-primary)] border border-[var(--accent-primary)]/20 flex items-center justify-center font-bold shrink-0">
                      <TrendingUp className="w-4 h-4 text-[var(--accent-primary)]" />
                    </div>
                    <div>
                      <h4 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-2">
                        <span>Alerta de Inversionistas Clave</span>
                        <span className="px-2 py-0.5 rounded bg-white/5 text-[#A1A1A1] font-mono text-[10px] border border-white/10">
                          HIGH-SCORE IR ALERT
                        </span>
                      </h4>
                      <p className="text-[12px] text-[#A1A1A1] font-medium mt-0.5">
                        Inversionistas prioritarios ({contacts.filter(c => (c.leadScore || 0) >= 75).slice(0, 2).map(c => c.name).join(', ')}...) listos para entrega de avances de Copper Giant Resources Corp.
                      </p>
                    </div>
                  </div>
                  <button
                    onClick={() => {
                      const topContact = contacts.find(c => (c.leadScore || 0) >= 75);
                      if (topContact) setSelectedContact360(topContact);
                    }}
                    className="px-3.5 py-1.5 rounded-sm bg-[var(--accent-primary)] hover:opacity-90 text-white font-semibold text-xs transition-all shrink-0 cursor-pointer shadow-sm"
                  >
                    Agendar Seguimiento 360°
                  </button>
                </div>
              )}
              
              {/* FINANCIAL TICKER WIDGET */}
              <FinancialTickerWidget />
              
              {/* SECTION 1: WORKSPACE HEADER & DAILY SCHEDULE HERO WIDGET */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-stretch">
                {/* Left Workspace Title & Stats Summary (Connected to var(--bg-card)) */}
                <ConcaveCard
                  bgColor="var(--bg-card)"
                  notchWidth={520}
                  notchHeight={52}
                  className="lg:col-span-2 shadow-2xl flex flex-col justify-between"
                  actionButton={
                    <div className="flex items-center justify-end gap-2 pr-2 w-full h-full">
                      <button
                        onClick={() => setShowDuplicateModal(true)}
                        title="Detectar y fusionar contactos duplicados"
                        className="px-3 py-1.5 rounded-full bg-[#161618]/90 border border-white/10 text-slate-300 text-xs font-black flex items-center gap-1.5 hover:bg-[#222225] hover:text-white transition-all shadow-md cursor-pointer"
                      >
                        <ShieldCheck className="w-3.5 h-3.5 text-amber-400" />
                        <span className="hidden sm:inline">Duplicados</span>
                      </button>
                      <button
                        onClick={() => setShowImportModal(true)}
                        title="Importar Contactos desde CSV"
                        className="px-3 py-1.5 rounded-full bg-[#161618]/90 border border-white/10 text-slate-300 text-xs font-black flex items-center gap-1.5 hover:bg-[#222225] hover:text-white transition-all shadow-md cursor-pointer"
                      >
                        <Upload className="w-3.5 h-3.5 text-emerald-400" />
                        <span className="hidden sm:inline">Importar CSV</span>
                      </button>
                      <button
                        onClick={handleExportCSV}
                        title="Exportar Contactos a CSV"
                        className="px-3 py-1.5 rounded-full bg-[#161618]/90 border border-white/10 text-slate-300 text-xs font-black flex items-center gap-1.5 hover:bg-[#222225] hover:text-white transition-all shadow-md cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5 text-[#FF002C]" />
                        <span className="hidden sm:inline">Exportar CSV</span>
                      </button>
                      <button
                        onClick={() => setShowAddContactModal(true)}
                        className="hs-pill-btn hs-btn-lime shadow-xl py-1.5 px-4 text-xs font-black flex items-center gap-1 hover:scale-105 transition-transform"
                      >
                        <Plus className="w-4 h-4" />
                        <span>New Contact</span>
                      </button>
                    </div>
                  }
                >
                  <div>
                    <div className="flex items-center justify-between flex-wrap gap-4 pt-12 2xl:pt-0 2xl:pr-[530px]">
                      <div>
                        <div className="flex items-center gap-3 sm:gap-4 flex-wrap">
                          <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight">Espacio de Trabajo CRM</h1>
                          <span
                            style={{ backgroundColor: 'var(--primary-color)', color: '#FFFFFF' }}
                            className="px-3 py-0.5 rounded-full font-bold text-xs shadow-md font-mono"
                          >
                            {(totalContacts || contacts.length).toLocaleString('en-US')} Leads
                          </span>
                        </div>
                        <p className="text-xs text-neutral-300 mt-1 font-medium leading-relaxed">
                          Panel corporativo activo: Copper Giant Resources Corp. | Mocoa Cu-Mo Project
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Stats Counters Grid (Responsive Grid) */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4 pt-5 mt-5 border-t border-white/5">
                    <div style={{ backgroundColor: 'var(--bg-card-inner)' }} className="p-4 rounded-sm border border-white/5 bento-card-spotlight">
                      <span className="text-xs text-neutral-400 font-semibold uppercase tracking-wider block mb-1">Inversionistas Activos</span>
                      <span className="text-2xl font-bold text-white font-mono">{contacts.filter(c => c.stage.includes('Interested')).length}</span>
                    </div>

                    <div style={{ backgroundColor: 'var(--bg-card-inner)' }} className="p-4 rounded-sm border border-white/5 bento-card-spotlight">
                      <span className="text-xs text-neutral-400 font-semibold uppercase tracking-wider block mb-1">Conexiones del Grafo</span>
                      <span style={{ color: 'var(--primary-color)' }} className="text-2xl font-bold font-mono">{contacts.reduce((acc, c) => acc + (c.sourceRelationships?.length || 0) + (c.targetRelationships?.length || 0), 0)} Conexiones</span>
                    </div>

                    <div style={{ backgroundColor: 'var(--bg-card-inner)' }} className="p-4 rounded-sm border border-white/5 bento-card-spotlight">
                      <span className="text-xs text-neutral-400 font-semibold uppercase tracking-wider block mb-1">Puntuación Promedio</span>
                      <span style={{ color: 'var(--secondary-color)' }} className="text-2xl font-bold font-mono">{contacts.length > 0 ? Math.round(contacts.reduce((acc, c) => acc + (c.leadScore || 0), 0) / contacts.length) : 0} pts</span>
                    </div>
                  </div>
                </ConcaveCard>

                {/* Right: Daily Schedule Hero Widget */}
                <DailyScheduleWidget onOpenAgenda={() => setShowAgendaModal(true)} />
              </div>

              {/* SECTION 2: NEW LEADS */}
              <div className="space-y-6">
                <div className="flex items-center justify-between flex-wrap gap-4 border-b border-white/5 pb-4">
                  <div className="flex items-center gap-3">
                    <h2 className="text-lg font-bold text-white">Directorio de Contactos</h2>
                    <span
                      style={{ backgroundColor: 'var(--bg-card)' }}
                      className="px-2.5 py-0.5 rounded-full text-slate-400 font-mono text-xs font-bold"
                    >
                      {(totalContacts || contacts.length).toLocaleString('en-US')} Leads
                    </span>

                    {/* View Mode Switcher Toolbar */}
                    <div className="flex items-center gap-1 p-1 rounded-sm bg-[#1C1B1B] border border-white/10 ml-2">
                      <button
                        onClick={() => setContactViewMode('grid')}
                        className={`p-1.5 rounded transition-all cursor-pointer ${
                          contactViewMode === 'grid' ? 'bg-[#2A2A2A] text-[var(--accent-primary)] border border-white/10' : 'text-neutral-400 hover:text-white'
                        }`}
                        title="Vista en Tarjetas Bento"
                      >
                        <LayoutGrid className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => setContactViewMode('list')}
                        className={`p-1.5 rounded transition-all cursor-pointer ${
                          contactViewMode === 'list' ? 'bg-[#2A2A2A] text-[var(--accent-primary)] border border-white/10' : 'text-neutral-400 hover:text-white'
                        }`}
                        title="Vista Lista Compacta Ejecutiva"
                      >
                        <List className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => setContactViewMode('table')}
                        className={`p-1.5 rounded transition-all cursor-pointer ${
                          contactViewMode === 'table' ? 'bg-[#2A2A2A] text-[var(--accent-primary)] border border-white/10' : 'text-neutral-400 hover:text-white'
                        }`}
                        title="Vista Tabla de Datos (Alta Densidad)"
                      >
                        <Table className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Filter Controls: Stage, Source & Interest Pills */}
                  <div className="flex items-center gap-3 overflow-x-auto pb-1 flex-wrap">
                    {/* Stage Filter */}
                    <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#161618] border border-white/10 text-xs">
                      <span className="text-[10px] font-black uppercase text-slate-400">Etapa:</span>
                      <select
                        value={selectedStage}
                        onChange={(e) => setSelectedStage(e.target.value)}
                        className="bg-transparent text-white font-bold text-xs focus:outline-none cursor-pointer"
                      >
                        <option value="ALL" className="bg-[#161618] text-white">Todas las Etapas</option>
                        <option value="First Contact" className="bg-[#161618] text-white">Primer Contacto</option>
                        <option value="Deck Sent" className="bg-[#161618] text-white">Presentación Enviada</option>
                        <option value="Meeting Scheduled" className="bg-[#161618] text-white">Reunión Agendada</option>
                        <option value="Follow-up Pending" className="bg-[#161618] text-white">Seguimiento Pendiente</option>
                        <option value="Interested - early" className="bg-[#161618] text-white">Interested - early</option>
                        <option value="Interested - considering" className="bg-[#161618] text-white">Interested - considering</option>
                        <option value="Interested - committed" className="bg-[#161618] text-white">Interested - committed</option>
                        <option value="Keep in Touch" className="bg-[#161618] text-white">Mantener Contacto</option>
                      </select>
                    </div>

                    {/* Source Filter */}
                    <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#161618] border border-white/10 text-xs">
                      <span className="text-[10px] font-black uppercase text-slate-400">Fuente:</span>
                      <select
                        value={selectedSource}
                        onChange={(e) => setSelectedSource(e.target.value)}
                        className="bg-transparent text-white font-bold text-xs focus:outline-none cursor-pointer"
                      >
                        <option value="ALL" className="bg-[#161618] text-white">Todas las Fuentes</option>
                        <option value="Networking" className="bg-[#161618] text-white">Networking</option>
                        <option value="Card Scan" className="bg-[#161618] text-white">Escáner Tarjeta</option>
                        <option value="Form" className="bg-[#161618] text-white">Formulario</option>
                        <option value="Import" className="bg-[#161618] text-white">Importación</option>
                        <option value="WhatsApp" className="bg-[#161618] text-white">WhatsApp</option>
                      </select>
                    </div>

                    {/* Interest Level Pills */}
                    {['ALL', 'Hot Client', 'Great Interest', 'Medium Interest', 'Low Interest'].map((filterItem) => {
                      const isSelected = selectedType === filterItem || (filterItem === 'ALL' && selectedType === 'ALL');

                      return (
                        <button
                          key={filterItem}
                          onClick={() => setSelectedType(filterItem)}
                          style={
                            isSelected
                              ? { backgroundColor: 'var(--primary-color)', color: '#000000' }
                              : { backgroundColor: 'var(--bg-card)' }
                          }
                          className={`px-4 py-1.5 rounded-full text-xs font-black transition-all ${
                            isSelected
                              ? 'shadow-md'
                              : 'text-slate-400 hover:text-white'
                          }`}
                        >
                          {filterItem}
                        </button>
                      );
                    })}

                    <button
                      onClick={() => {
                        const listName = window.prompt('Nombre para esta Smart List:');
                        if (!listName?.trim()) return;
                        const next = [
                          ...smartLists,
                          { id: String(Date.now()), name: listName.trim(), searchTerm, selectedType, selectedStage, selectedSource },
                        ];
                        setSmartLists(next);
                        try { localStorage.setItem('crm_smart_lists', JSON.stringify(next)); } catch {}
                      }}
                      className="px-3 py-1.5 rounded-full bg-white/5 hover:bg-white/10 text-emerald-400 border border-emerald-500/30 text-xs font-bold cursor-pointer"
                    >
                      + Guardar Vista
                    </button>
                  </div>

                  {smartLists.length > 0 && (
                    <div className="flex items-center gap-2 flex-wrap pt-1">
                      <span className="text-[10px] font-black uppercase text-slate-500">Smart Lists:</span>
                      {smartLists.map((sl) => (
                        <div key={sl.id} className="flex items-center gap-1 bg-white/5 border border-white/10 rounded-full px-3 py-1 text-xs">
                          <button
                            onClick={() => {
                              setSearchTerm(sl.searchTerm);
                              setSelectedType(sl.selectedType);
                              setSelectedStage(sl.selectedStage);
                              setSelectedSource(sl.selectedSource);
                            }}
                            className="text-slate-200 hover:text-white font-semibold"
                          >
                            {sl.name}
                          </button>
                          <button
                            onClick={() => {
                              const next = smartLists.filter((x) => x.id !== sl.id);
                              setSmartLists(next);
                              try { localStorage.setItem('crm_smart_lists', JSON.stringify(next)); } catch {}
                            }}
                            className="text-slate-500 hover:text-red-400 ml-1 font-bold"
                            title="Eliminar Smart List"
                          >
                            ×
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Contacts Multi-View Display (Grid / List / Table) */}
                {loading ? (
                  <div className="text-center py-20 text-slate-500 font-mono text-xs">
                    Cargando contactos del espacio de trabajo...
                  </div>
                ) : contacts.length > 0 ? (
                  <>
                    {/* MODE 1: BENTO CARDS GRID */}
                    {contactViewMode === 'grid' && (
                      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6 w-full">
                        {contacts.slice(0, visibleLimit).map((contact) => (
                          <ConcaveCard
                            key={contact.id}
                            bgColor="var(--bg-card)"
                            notchWidth={50}
                            notchHeight={50}
                            className="flex flex-col justify-between group transition-all shadow-2xl"
                            actionButton={
                              <button
                                onClick={() => setSelectedContact360(contact)}
                                style={{ backgroundColor: 'var(--bg-card-inner)' }}
                                className="w-9 h-9 rounded-full text-slate-200 flex items-center justify-center transition-transform hover:scale-110 shadow-md"
                                title="Ver Perfil 360°"
                              >
                                <ArrowUpRight className="w-4 h-4 stroke-[2.5]" />
                              </button>
                            }
                          >
                            <div>
                              <div className="flex items-start justify-between gap-3 mb-4 pr-12">
                                <div className="flex items-center gap-3.5 min-w-0 flex-1">
                                  <div
                                    style={{ borderColor: 'var(--primary-color)', backgroundColor: 'var(--bg-card-inner)' }}
                                    className="w-12 h-12 rounded-full border-2 text-white flex items-center justify-center font-black text-lg shadow-md shrink-0"
                                  >
                                    {contact.name.charAt(0)}
                                  </div>
                                  <div className="min-w-0 flex-1">
                                    <h3 className="font-extrabold text-sm text-white group-hover:text-[var(--accent-primary)] transition-colors truncate">
                                      {contact.name}
                                    </h3>
                                    <p className="text-xs text-slate-400 font-medium truncate">
                                      {contact.title || 'Investor'} {contact.company ? `at ${contact.company}` : ''}
                                    </p>
                                  </div>
                                </div>
                              </div>

                              <div style={{ backgroundColor: 'var(--bg-card-inner)' }} className="p-3.5 rounded-sm mb-4 space-y-2">
                                <div className="flex items-center justify-between text-xs gap-2">
                                  <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider shrink-0">Fuente</span>
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span style={{ backgroundColor: 'var(--bg-card)' }} className="px-2.5 py-0.5 rounded-full text-slate-200 text-[10px] font-bold">
                                      {contact.source || 'LinkedIn'}
                                    </span>
                                    <span style={{ backgroundColor: 'var(--bg-card)' }} className="px-2.5 py-0.5 rounded-full text-slate-400 text-[10px] font-bold">
                                      Email
                                    </span>
                                  </div>
                                </div>

                                <div className="flex items-center justify-between pt-1 border-t border-white/5">
                                  <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-300">
                                    <Flame className="w-3.5 h-3.5 text-amber-400" />
                                    <span className="text-[10px] uppercase tracking-wider text-slate-400">Rating</span>
                                  </div>
                                  <div className="flex items-center gap-1 shrink-0">
                                    <span className="w-2 h-2 rounded-full bg-rose-500" />
                                    <span className="w-2 h-2 rounded-full bg-red-500" />
                                    <span className="w-2 h-2 rounded-full bg-amber-400" />
                                    <span className="w-2 h-2 rounded-full bg-emerald-400" />
                                    <span className="w-2 h-2 rounded-full" style={{ backgroundColor: 'var(--primary-color)' }} />
                                  </div>
                                </div>
                              </div>

                              <div className="flex items-center gap-2 flex-wrap mb-4">
                                <span
                                  style={{
                                    backgroundColor: 'var(--primary-color-alpha)',
                                    color: 'var(--primary-color)',
                                  }}
                                  className="inline-flex whitespace-nowrap text-[10px] font-black px-3 py-1 rounded-full"
                                >
                                  {contact.stage}
                                </span>
                                <span style={{ backgroundColor: 'var(--bg-card-inner)' }} className="inline-flex whitespace-nowrap text-[10px] font-black px-3 py-1 rounded-full text-slate-300">
                                  {contact.investorType}
                                </span>
                              </div>
                            </div>

                            <div className="pt-4 border-t border-white/5 flex items-center justify-between gap-2">
                              <span style={{ color: 'var(--primary-color)' }} className="text-[11px] font-mono font-bold shrink-0">
                                Score: {contact.leadScore} pts
                              </span>
                              <button
                                onClick={() => setSelectedContact360(contact)}
                                className="hs-pill-btn hs-btn-lime py-1.5 px-4 text-xs font-black shrink-0"
                              >
                                <span>Perfil 360°</span>
                              </button>
                            </div>
                          </ConcaveCard>
                        ))}
                      </div>
                    )}

                    {/* MODE 2: COMPACT EXECUTIVE LIST */}
                    {contactViewMode === 'list' && (
                      <div className="space-y-2.5 w-full">
                        {contacts.slice(0, visibleLimit).map((contact) => (
                          <div
                            key={contact.id}
                            className="p-3.5 rounded-sm bg-[#1C1B1B] border border-white/10 hover:bg-[#222121] hover:border-white/20 transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-4 group"
                          >
                            <div className="flex items-center gap-3.5 min-w-0 flex-1">
                              <div className="w-9 h-9 rounded-sm bg-[var(--accent-primary-subtle)] text-[var(--accent-primary)] border border-[var(--accent-primary)]/20 font-bold text-sm flex items-center justify-center shrink-0">
                                {contact.name.charAt(0)}
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2">
                                  <h3 className="font-bold text-sm text-white group-hover:text-[var(--accent-primary)] transition-colors truncate">
                                    {contact.name}
                                  </h3>
                                  <span className="px-2 py-0.5 rounded bg-white/5 text-[#A1A1A1] border border-white/10 font-mono text-[10px] shrink-0">
                                    {contact.stage}
                                  </span>
                                </div>
                                <p className="text-xs text-[#A1A1A1] font-medium truncate mt-0.5">
                                  {contact.title || 'Investor'} {contact.company ? `at ${contact.company}` : ''} • Origen: {contact.source || 'Direct'}
                                </p>
                              </div>
                            </div>

                            <div className="flex items-center gap-4 shrink-0">
                              <div className="text-right hidden md:block font-mono">
                                <span className="text-xs font-semibold text-[var(--accent-primary)] block">
                                  {contact.leadScore} pts
                                </span>
                                <span className="text-[10px] text-[#757575] uppercase block">
                                  {contact.investorType || 'General'}
                                </span>
                              </div>

                              <button
                                onClick={() => setSelectedContact360(contact)}
                                className="px-3 py-1.5 rounded-sm border border-white/10 bg-white/[0.03] hover:bg-[var(--accent-primary)] hover:text-white hover:border-transparent text-xs font-semibold transition-all duration-150 cursor-pointer flex items-center gap-1 text-white"
                              >
                                <span>Perfil 360°</span>
                                <ArrowUpRight className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* MODE 3: HIGH DENSITY DATA TABLE */}
                    {contactViewMode === 'table' && (
                      <div className="overflow-x-auto rounded-sm border border-white/10 bg-[#1C1B1B]">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="border-b border-white/10 bg-[#2A2A2A] text-neutral-400 font-mono text-[11px] uppercase tracking-wider">
                              <th className="py-3 px-4 font-semibold">Inversionista / Contacto</th>
                              <th className="py-3 px-4 font-semibold">Empresa & Cargo</th>
                              <th className="py-3 px-4 font-semibold">Etapa Pipeline</th>
                              <th className="py-3 px-4 font-semibold">Fuente / Perfil</th>
                              <th className="py-3 px-4 font-semibold text-right">Lead Score</th>
                              <th className="py-3 px-4 font-semibold text-center">Acción</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-white/5 text-neutral-200">
                            {contacts.slice(0, visibleLimit).map((contact) => (
                              <tr key={contact.id} className="hover:bg-white/[0.04] transition-colors group">
                                <td className="py-3 px-4">
                                  <div className="flex items-center gap-2.5">
                                    <div className="w-7 h-7 rounded bg-[var(--accent-primary-subtle)] text-[var(--accent-primary)] border border-[var(--accent-primary)]/20 font-bold text-xs flex items-center justify-center shrink-0">
                                      {contact.name.charAt(0)}
                                    </div>
                                    <span className="font-bold text-white group-hover:text-[var(--accent-primary)] transition-colors">
                                      {contact.name}
                                    </span>
                                  </div>
                                </td>
                                <td className="py-3 px-4 text-neutral-400">
                                  {contact.company || 'N/A'} {contact.title ? `(${contact.title})` : ''}
                                </td>
                                <td className="py-3 px-4">
                                  <span className="px-2 py-0.5 rounded bg-white/5 text-[#A1A1A1] border border-white/10 font-mono text-[10px]">
                                    {contact.stage}
                                  </span>
                                </td>
                                <td className="py-3 px-4 text-neutral-400 font-mono text-[11px]">
                                  {contact.source || 'Direct'} / {contact.investorType || 'General'}
                                </td>
                                <td className="py-3 px-4 text-right font-mono font-bold text-[var(--accent-primary)]">
                                  {contact.leadScore} pts
                                </td>
                                <td className="py-3 px-4 text-center">
                                  <button
                                    onClick={() => setSelectedContact360(contact)}
                                    className="px-2.5 py-1 rounded border border-white/10 bg-white/[0.03] hover:bg-[var(--accent-primary)] hover:text-white hover:border-transparent text-[11px] font-medium transition-all cursor-pointer inline-flex items-center gap-1"
                                  >
                                    <span>Ver 360°</span>
                                    <ArrowUpRight className="w-3 h-3" />
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {/* Pagination / Load More Bar for 5,000+ Contacts */}
                    {(contacts.length > visibleLimit || totalContacts > contacts.length) && (
                      <div className="flex flex-col sm:flex-row items-center justify-between gap-4 p-4 rounded-sm bg-[#1C1B1B] border border-white/10 mt-4">
                        <span className="text-xs text-slate-400 font-mono">
                          Mostrando <strong className="text-white">{Math.min(visibleLimit, contacts.length)}</strong> de{' '}
                          <strong className="text-[#FF002C]">{totalContacts || contacts.length}</strong> contactos
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            onClick={async () => {
                              const nextLimit = visibleLimit + 60;
                              setVisibleLimit(nextLimit);
                              if (nextLimit > contacts.length && totalContacts > contacts.length) {
                                const query = new URLSearchParams();
                                if (searchTerm) query.append('search', searchTerm);
                                if (selectedStage !== 'ALL') query.append('stage', selectedStage);
                                if (selectedSource !== 'ALL') query.append('source', selectedSource);
                                query.append('limit', '120');
                                query.append('offset', String(contacts.length));
                                const res = await fetch(`/api/contacts?${query.toString()}`);
                                const data = await res.json();
                                if (data.success && Array.isArray(data.contacts)) {
                                  setContacts((prev) => [...prev, ...data.contacts]);
                                }
                              }
                            }}
                            className="px-4 py-2 rounded-full bg-[#FF002C] text-white text-xs font-black hover:brightness-110 transition-all cursor-pointer shadow-lg"
                          >
                            + Cargar 60 más
                          </button>
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <div style={{ backgroundColor: 'var(--bg-card)' }} className="text-center py-20 p-8 rounded-[28px] text-slate-400 text-xs">
                    No se encontraron contactos que coincidan con los filtros.
                  </div>
                )}
              </div>

              {/* SECTION 3: YOUR DAYS TASKS */}
              <div className="space-y-6 pt-4 border-t border-white/5">
                <div className="flex items-center justify-between flex-wrap gap-4">
                  <div className="flex items-center gap-3">
                    <h2 className="text-xl font-black text-white">Your Days Tasks</h2>
                    <span style={{ backgroundColor: 'var(--bg-card)' }} className="px-2.5 py-0.5 rounded-full text-slate-400 font-mono text-xs font-bold">
                      16 Tasks
                    </span>
                  </div>

                  {/* Task Status Filters */}
                  <div className="flex items-center gap-2 overflow-x-auto pb-1">
                    {['All', 'Hot', 'Due Today', 'Overdue', 'Completed'].map((taskFilter, i) => (
                      <button
                        key={taskFilter}
                        style={{
                          backgroundColor: i === 0 ? 'var(--bg-card-inner)' : 'var(--bg-card)',
                        }}
                        className={`px-4 py-1.5 rounded-full text-xs font-black transition-all ${
                          i === 0 ? 'text-white' : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {taskFilter}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Task Cards Grid */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                  {upcomingEvents.length === 0 ? (
                    <div className="col-span-3 text-center py-10 text-slate-400 text-sm">
                      No hay reuniones próximas programadas.
                    </div>
                  ) : (
                    upcomingEvents.map((evt, idx) => (
                      <ConcaveCard
                        key={evt.id || idx}
                        bgColor="var(--bg-card)"
                        notchWidth={50}
                        notchHeight={50}
                        actionButton={
                          <button style={{ backgroundColor: 'var(--bg-card-inner)' }} className="w-8 h-8 rounded-full text-slate-200 flex items-center justify-center">
                            <ArrowUpRight className="w-4 h-4 stroke-[2.5]" />
                          </button>
                        }
                        className="flex flex-col justify-between space-y-4 shadow-xl"
                      >
                        <div>
                          <div className="flex items-center justify-between mb-3 pr-12">
                            <div className="flex items-center gap-2.5">
                              <div className="w-9 h-9 rounded-full bg-[#222225] border-2 border-white/20 flex items-center justify-center text-xs font-bold text-white">
                                {evt.contactName ? evt.contactName.charAt(0) : 'U'}
                              </div>
                              <div>
                                <h4 className="text-xs font-black text-white">{evt.contactName || 'Unassigned Contact'}</h4>
                                <p className="text-[10px] font-bold text-slate-400">Scheduled Event</p>
                              </div>
                            </div>
                          </div>

                          <div className="my-3 space-y-1">
                            <h3 className="text-xl font-black text-white tracking-tight">{evt.title || 'Meeting'}</h3>
                            <p className="text-xs font-mono font-bold text-slate-400">
                              {evt.startTime ? new Date(evt.startTime).toLocaleString() : 'TBD'}
                            </p>
                          </div>
                        </div>

                        <div className="pt-2 border-t border-white/5 flex items-center justify-between">
                          <button
                            onClick={() => evt.meetingUrl ? window.open(evt.meetingUrl, '_blank') : setShowVideoModal(true)}
                            style={{ backgroundColor: 'var(--bg-card-inner)' }}
                            className="px-3 py-1.5 rounded-full text-slate-300 text-xs font-bold hover:text-white"
                          >
                            Unirse
                          </button>
                          <button onClick={() => setShowVideoModal(true)} style={{ backgroundColor: 'var(--bg-card-inner)' }} className="w-8 h-8 rounded-full text-white flex items-center justify-center">
                            <Video className="w-4 h-4" />
                          </button>
                        </div>
                      </ConcaveCard>
                    ))
                  )}
                </div>
              </div>

            </div>
            </ErrorBoundary>
          )}

          {activeTab === 'graph' && (
            <ContactGraphView
              contacts={contacts}
              onOpen360={(c) => setSelectedContact360(c)}
              onRefresh={fetchContacts}
            />
          )}

          {activeTab === 'followup' && (
            <ErrorBoundary>
              <KanbanPipeline
                contacts={contacts}
                onOpen360={(c) => setSelectedContact360(c)}
                onRefresh={fetchContacts}
                tenantName={brandName}
              />
            </ErrorBoundary>
          )}

          {activeTab === 'roadshows' && (
            <RoadshowManager contacts={contacts} onOpen360={(c) => setSelectedContact360(c)} />
          )}

          {activeTab === 'meetings' && (
            <MeetingRecorder />
          )}

          {activeTab === 'whatsapp' && (
            <WhatsAppManager />
          )}

          {activeTab === 'ghl' && (
            <ErrorBoundary>
              <GhlDashboard />
            </ErrorBoundary>
          )}

          {activeTab === 'workflows' && (
            <WorkflowsManager />
          )}

          {activeTab === 'hermes-agent' && (
            <ErrorBoundary>
              <HermesAgentStudio />
            </ErrorBoundary>
          )}

          {activeTab === 'media-drive' && (
            <MediaDriveManager />
          )}

          {activeTab === 'social-calendar' && (
            <SocialCalendarManager />
          )}

          {activeTab === 'settings' && (
            <ThemeCustomizer
              brandName={brandName}
              setBrandName={setBrandName}
              brandLogo={brandLogo}
              setBrandLogo={setBrandLogo}
              primaryColor={primaryColor}
              setPrimaryColor={setPrimaryColor}
              accentPurple={accentPurple}
              setAccentPurple={setAccentPurple}
            />
          )}

          {activeTab === 'analytics' && (
            <ErrorBoundary>
              <IRMetricsDashboard contacts={contacts} onOpenContact360={(c) => setSelectedContact360(c)} tenantName={brandName} />
            </ErrorBoundary>
          )}

          {activeTab === 'kaizen-radar' && (
            <ErrorBoundary>
              <KaizenWebIntelligence />
            </ErrorBoundary>
          )}

          {activeTab === 'users' && (
            <UserRoleManager />
          )}

          {activeTab === 'backups' && (
            <ErrorBoundary>
              <BackupManager />
            </ErrorBoundary>
          )}
        </main>
      </div>

      {showOtpLoginModal && (
        <WhatsAppOtpLogin
          onSuccess={(loggedUser) => {
            setUser(loggedUser);
            setShowOtpLoginModal(false);
          }}
          onCancel={() => setShowOtpLoginModal(false)}
        />
      )}
      {/* Interactive Floating 360° Dossier */}
      {selectedContact360 && (
        <ErrorBoundary>
          <Contact360View
            contact={selectedContact360}
            onClose={() => setSelectedContact360(null)}
            onRefresh={fetchContacts}
            onOpenCardScanner={() => {
              setSelectedContact360(null);
              setShowAddContactModal(true);
            }}
            onOpenVoiceRecorder={() => {
              setSelectedContact360(null);
              setActiveTab('meetings');
            }}
          />
        </ErrorBoundary>
      )}

      {showAddContactModal && (
        <ContactModal
          onClose={() => setShowAddContactModal(false)}
          onSuccess={fetchContacts}
        />
      )}

      {/* Live WebRTC Video Call Room */}
      {showVideoModal && (
        <RealWebRtcRoom onClose={() => setShowVideoModal(false)} />
      )}

      {/* Real Agenda & Calendar Sync Modal */}
      {showAgendaModal && (
        <div className="fixed inset-0 bg-black/85 backdrop-blur-md z-50 flex items-center justify-center p-4 animate-fadeIn">
          <div style={{ backgroundColor: 'var(--bg-card)' }} className="w-full max-w-xl p-6 rounded-[28px] shadow-2xl space-y-5 border border-white/10">
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <h3 className="text-sm font-black text-white flex items-center gap-2">
                <Calendar style={{ color: 'var(--primary-color)' }} className="w-4 h-4" />
                <span>Real Calendar & iCal Feed Sync</span>
              </h3>
              <button onClick={() => setShowAgendaModal(false)} className="w-8 h-8 rounded-full text-slate-400 hover:text-white flex items-center justify-center bg-[#222225]">
                ✕
              </button>
            </div>

            <div className="space-y-4">
              {/* iCal Feed Import Section */}
              <div className="p-4 rounded-sm bg-[#161618] border border-white/10 space-y-2">
                <div className="text-xs font-black text-amber-400 uppercase tracking-wider">Sync External Calendar (Google / Outlook / Apple)</div>
                <p className="text-[11px] text-slate-400">
                  Paste your shared <strong>iCal (.ics) feed URL</strong> to automatically sync your meetings to this CRM.
                </p>
                <div className="flex gap-2 pt-1">
                  <input
                    type="text"
                    value={icalUrl}
                    onChange={(e) => setIcalUrl(e.target.value)}
                    placeholder="https://calendar.google.com/calendar/ical/.../basic.ics"
                    className="flex-1 px-3 py-2 rounded-sm bg-[#0b0b0c] border border-white/10 text-xs text-white font-mono placeholder-slate-600"
                  />
                  <button
                    onClick={async () => {
                      const url = icalUrl;
                      if (!url) return;
                      try {
                        const res = await fetch('/api/calendar/sync', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ icalUrl: url }),
                        });
                        const data = await res.json();
                        alert(data.message || data.error);
                        setShowAgendaModal(false);
                      } catch (e: any) {
                        alert(e.message);
                      }
                    }}
                    className="px-4 py-2 rounded-sm bg-amber-500 text-slate-950 font-black text-xs hover:bg-amber-400"
                  >
                    Sync iCal
                  </button>
                </div>
              </div>

              {/* 1-Click Meeting Scheduling */}
              <div className="p-4 rounded-sm bg-[#161618] border border-white/10 space-y-3">
                <div className="text-xs font-black text-[#FF0015] uppercase tracking-wider">1-Click Instant Calendar Invite Generator</div>
                <div className="space-y-2">
                  <input
                    type="text"
                    id="evt-title-input"
                    placeholder="Meeting Title (e.g. Mocoa Project Investor Review)"
                    className="w-full px-3 py-2 rounded-sm bg-[#0b0b0c] border border-white/10 text-xs text-white"
                  />
                  <div className="flex gap-2">
                    <button
                      onClick={async () => {
                        const titleInput = document.getElementById('evt-title-input') as HTMLInputElement;
                        const title = titleInput?.value || 'Investor IR Meeting';
                        const res = await fetch('/api/calendar/events', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({
                            title,
                            startTime: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
                          }),
                        });
                        const data = await res.json();
                        if (data.success && data.syncLinks) {
                          window.open(data.syncLinks.googleUrl, '_blank');
                        }
                      }}
                      className="flex-1 py-2 rounded-sm bg-[#FF0015]/15 text-white text-xs font-bold border border-[#FF0015]/40 hover:bg-[#FF0015]/25"
                    >
                      Sync to Google Calendar
                    </button>
                    <button
                      onClick={async () => {
                        const titleInput = document.getElementById('evt-title-input') as HTMLInputElement;
                        const title = titleInput?.value || 'Investor IR Meeting';
                        const res = await fetch('/api/calendar/events', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({
                            title,
                            startTime: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
                          }),
                        });
                        const data = await res.json();
                        if (data.success && data.syncLinks) {
                          window.open(data.syncLinks.outlookUrl, '_blank');
                        }
                      }}
                      className="flex-1 py-2 rounded-sm bg-white/5 text-neutral-200 text-xs font-bold border border-white/15 hover:bg-white/10"
                    >
                      Sync to Outlook Web
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* Import CSV Modal */}
      <ImportCSVModal
        isOpen={showImportModal}
        onClose={() => setShowImportModal(false)}
        onSuccess={() => {
          fetchContacts();
        }}
        tenantName={brandName}
      />
      {showDuplicateModal && (
        <DuplicateMergeModal
          onClose={() => setShowDuplicateModal(false)}
          onMerged={() => fetchContacts()}
        />
      )}
      <CommandPalette
        onNavigateTab={(tab) => setActiveTab(tab)}
        onSelectContact={(c) => setSelectedContact360(c)}
        onNewContact={() => setShowAddContactModal(true)}
      />
    </div>
  );
}
