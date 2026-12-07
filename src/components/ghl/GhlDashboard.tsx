'use client';

import React, { useEffect, useState } from 'react';
import {
  Zap,
  RefreshCw,
  Copy,
  Check,
  Users,
  Workflow,
  TrendingUp,
  Activity,
  Tag,
  FileText,
  GitBranch,
  AlertCircle,
} from 'lucide-react';

interface GhlSummary {
  configured: boolean;
  locationId?: string;
  locationName?: string;
  totalContacts?: number;
  crmTotalContacts?: number;
  totalOpportunities?: number;
  opportunitiesValue?: number;
  checkedAt?: string;
  recentContacts?: {
    id: string;
    name: string;
    email: string;
    phone: string;
    source: string;
    tags: string[];
    dateAdded: string;
  }[];
  pipelines?: { id: string; name: string; stages: string[] }[];
  workflows?: { id: string; name: string; status: string }[];
  forms?: { id: string; name: string }[];
  tags?: string[];
}

export default function GhlDashboard() {
  const [data, setData] = useState<GhlSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);
  const [copiedWebhook, setCopiedWebhook] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadSummary = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/ghl/sync');
      const json = await res.json();
      if (!res.ok || !json.success) {
        setError(json.error || 'No se pudo consultar GoHighLevel');
      } else {
        setData(json);
      }
    } catch (e: any) {
      setError(e?.message || 'Error de conexión');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadSummary();
  }, []);

  const handleSyncNow = async () => {
    setSyncing(true);
    setSyncMsg(null);
    setError(null);
    try {
      const res = await fetch('/api/ghl/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ direction: 'both', limit: 100 }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setError(json.error || 'Error ejecutando sincronización');
      } else {
        const r = json.report || {};
        setSyncMsg(
          `Sync completo: ${r.pulled ?? 0} revisados en GHL · ${r.createdInCrm ?? 0} nuevos en CRM · ${r.syncedToBrevo ?? 0} a Brevo · ${r.pushedToGhl ?? 0} actualizados en GHL`
        );
        await loadSummary();
      }
    } catch (e: any) {
      setError(e?.message || 'Error de red en sincronización');
    } finally {
      setSyncing(false);
    }
  };

  const handleCopyWebhook = async () => {
    const url = `${window.location.origin}/api/webhooks/ghl`;
    await navigator.clipboard.writeText(url).catch(() => {});
    setCopiedWebhook(true);
    setTimeout(() => setCopiedWebhook(false), 2500);
  };

  const workflows = data?.workflows || [];
  const publishedCount = workflows.filter((w) => w.status === 'published').length;
  const draftCount = workflows.length - publishedCount;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-[#1C1B1B] border border-white/10 rounded-sm p-5">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-sm bg-[#FF002C]/15 border border-[#FF002C]/40 flex items-center justify-center text-[#FF002C]">
              <Zap className="w-4 h-4" />
            </div>
            <h2 className="text-lg font-black tracking-tight text-white">
              GoHighLevel Live · {data?.locationName || 'Libero Cobre'}
            </h2>
            <span
              className={`px-2 py-0.5 text-[10px] font-mono font-bold uppercase rounded-sm border ${
                loading
                  ? 'bg-white/5 text-slate-300 border-white/15'
                  : data?.configured
                    ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                    : 'bg-red-500/15 text-[#FF002C] border-[#FF002C]/30'
              }`}
            >
              {loading ? 'Cargando...' : data?.configured ? 'Conectado' : 'Sin configurar'}
            </span>
          </div>
          <p className="text-xs text-slate-400">
            Sincronización bidireccional en vivo: GoHighLevel ↔ CopperCRM ↔ Brevo (Lista #3)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleCopyWebhook}
            className="px-3.5 py-2 rounded-sm bg-[#111113] hover:bg-white/10 border border-white/15 text-xs font-bold text-slate-200 flex items-center gap-2 transition-colors"
          >
            {copiedWebhook ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5 text-slate-400" />}
            <span>{copiedWebhook ? 'Webhook copiado' : 'Copiar URL Webhook'}</span>
          </button>

          <button
            type="button"
            onClick={handleSyncNow}
            disabled={syncing || loading}
            className="px-4 py-2 rounded-sm bg-[#FF002C] hover:bg-[#d90025] text-white text-xs font-black uppercase tracking-wider shadow-lg shadow-red-500/20 flex items-center gap-2 transition-all disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
            <span>{syncing ? 'Sincronizando...' : 'Sincronizar Ahora'}</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-sm bg-red-500/10 border border-red-500/30 text-xs text-red-300 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-[#FF002C] shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {syncMsg && (
        <div className="p-3.5 rounded-sm bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300 font-medium">
          {syncMsg}
        </div>
      )}

      {/* 4 KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-[#1C1B1B] border border-white/10 rounded-sm p-4 space-y-1.5">
          <div className="flex items-center justify-between text-[11px] font-mono uppercase text-slate-400">
            <span>Contactos GHL / CRM</span>
            <Users className="w-4 h-4 text-[#FF002C]" />
          </div>
          <div className="text-2xl font-black text-white">
            {loading ? '—' : (data?.totalContacts ?? 0).toLocaleString()}
            <span className="text-xs font-normal text-slate-400 ml-2">
              / {(data?.crmTotalContacts ?? 0).toLocaleString()} CRM
            </span>
          </div>
          <p className="text-[11px] text-slate-400">Base sincronizada con Brevo Lista #3</p>
        </div>

        <div className="bg-[#1C1B1B] border border-white/10 rounded-sm p-4 space-y-1.5">
          <div className="flex items-center justify-between text-[11px] font-mono uppercase text-slate-400">
            <span>Workflows GHL</span>
            <Workflow className="w-4 h-4 text-[#FF002C]" />
          </div>
          <div className="text-2xl font-black text-white">
            {loading ? '—' : workflows.length}
            <span className="text-xs font-normal text-slate-400 ml-2">
              ({publishedCount} activos · {draftCount} draft)
            </span>
          </div>
          <p className="text-[11px] text-slate-400">Flujos de Newsletter y Nurture</p>
        </div>

        <div className="bg-[#1C1B1B] border border-white/10 rounded-sm p-4 space-y-1.5">
          <div className="flex items-center justify-between text-[11px] font-mono uppercase text-slate-400">
            <span>Oportunidades</span>
            <TrendingUp className="w-4 h-4 text-[#FF002C]" />
          </div>
          <div className="text-2xl font-black text-white">
            {loading ? '—' : data?.totalOpportunities ?? 0}
            <span className="text-xs font-normal text-emerald-400 ml-2">
              ${(data?.opportunitiesValue ?? 0).toLocaleString()}
            </span>
          </div>
          <p className="text-[11px] text-slate-400">
            {(data?.pipelines || []).length} pipelines configurados
          </p>
        </div>

        <div className="bg-[#1C1B1B] border border-white/10 rounded-sm p-4 space-y-1.5">
          <div className="flex items-center justify-between text-[11px] font-mono uppercase text-slate-400">
            <span>Formularios & Tags</span>
            <Activity className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="text-2xl font-black text-white">
            {loading ? '—' : `${data?.forms?.length ?? 0} Forms`}
            <span className="text-xs font-normal text-slate-400 ml-2">
              · {data?.tags?.length ?? 0} Tags
            </span>
          </div>
          <p className="text-[11px] text-slate-400 truncate">
            Último chequeo: {data?.checkedAt ? new Date(data.checkedAt).toLocaleTimeString() : '—'}
          </p>
        </div>
      </div>

      {/* 3 Detail Blocks */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Últimos contactos en GHL */}
        <div className="bg-[#1C1B1B] border border-white/10 rounded-sm p-4 space-y-3 lg:col-span-1">
          <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
            <h3 className="text-xs font-black uppercase tracking-wider text-white flex items-center gap-2">
              <Users className="w-3.5 h-3.5 text-[#FF002C]" />
              Últimos Contactos en GHL
            </h3>
          </div>
          <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
            {(data?.recentContacts || []).map((c) => (
              <div key={c.id} className="p-2.5 rounded-sm bg-[#111113] border border-white/5 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-white truncate">{c.name}</span>
                  <span className="text-[10px] font-mono text-slate-400 shrink-0">{c.source}</span>
                </div>
                <div className="text-[11px] text-slate-400 truncate">
                  {c.email || c.phone || 'Sin correo/teléfono'}
                </div>
                {c.tags?.length > 0 && (
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {c.tags.slice(0, 4).map((t) => (
                      <span key={t} className="px-1.5 py-0.5 text-[9px] font-mono rounded-xs bg-white/5 text-slate-300 border border-white/10">
                        {t}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))}
            {!loading && (data?.recentContacts || []).length === 0 && (
              <p className="text-xs text-slate-500">Sin contactos recientes.</p>
            )}
          </div>
        </div>

        {/* Workflows y Formularios */}
        <div className="bg-[#1C1B1B] border border-white/10 rounded-sm p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
            <h3 className="text-xs font-black uppercase tracking-wider text-white flex items-center gap-2">
              <Workflow className="w-3.5 h-3.5 text-[#FF002C]" />
              Workflows y Formularios
            </h3>
          </div>
          <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
            {workflows.map((w) => (
              <div key={w.id} className="flex items-center justify-between gap-2 p-2 rounded-sm bg-[#111113] border border-white/5">
                <span className="text-xs text-slate-200 truncate">{w.name}</span>
                <span
                  className={`px-2 py-0.5 text-[10px] font-mono uppercase rounded-xs shrink-0 ${
                    w.status === 'published'
                      ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                      : 'bg-amber-500/10 text-amber-300 border border-amber-500/30'
                  }`}
                >
                  {w.status}
                </span>
              </div>
            ))}
            {(data?.forms || []).length > 0 && (
              <div className="pt-2 border-t border-white/10 space-y-1.5">
                <div className="text-[10px] font-mono uppercase text-slate-400 flex items-center gap-1.5">
                  <FileText className="w-3 h-3 text-[#FF002C]" /> Formularios activos
                </div>
                {(data?.forms || []).map((f) => (
                  <div key={f.id} className="text-xs text-slate-300 px-2 py-1 rounded-sm bg-white/5">
                    {f.name}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Pipelines y Tags */}
        <div className="bg-[#1C1B1B] border border-white/10 rounded-sm p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
            <h3 className="text-xs font-black uppercase tracking-wider text-white flex items-center gap-2">
              <GitBranch className="w-3.5 h-3.5 text-[#FF002C]" />
              Pipelines y Etiquetas
            </h3>
          </div>
          <div className="space-y-3 max-h-80 overflow-y-auto pr-1">
            {(data?.pipelines || []).map((p) => (
              <div key={p.id} className="p-2.5 rounded-sm bg-[#111113] border border-white/5 space-y-1.5">
                <div className="text-xs font-bold text-white">{p.name}</div>
                <div className="flex flex-wrap gap-1">
                  {p.stages.map((s) => (
                    <span key={s} className="px-1.5 py-0.5 text-[10px] rounded-xs bg-white/5 text-slate-300 border border-white/10">
                      {s}
                    </span>
                  ))}
                </div>
              </div>
            ))}
            {(data?.tags || []).length > 0 && (
              <div className="pt-2 border-t border-white/10 space-y-1.5">
                <div className="text-[10px] font-mono uppercase text-slate-400 flex items-center gap-1.5">
                  <Tag className="w-3 h-3 text-[#FF002C]" /> Tags en GHL
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(data?.tags || []).map((t) => (
                    <span key={t} className="px-2 py-0.5 text-[10px] font-mono rounded-xs bg-[#FF002C]/10 text-red-300 border border-[#FF002C]/30">
                      {t}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
