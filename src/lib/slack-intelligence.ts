import { SLACK_CHANNELS } from '@/lib/slack-client';

export interface SlackThreadContext {
  updatedAt: number;
  activeContact?: string;
  activeCompany?: string;
  activeCampaignId?: number;
  activeFiles: string[];
  recentTools: string[];
  lastSummary?: string;
}

const threadContextStore = new Map<string, SlackThreadContext>();
const MAX_THREAD_CONTEXTS = 300;

export function getThreadContextKey(channel: string, threadTs: string): string {
  return `${channel}:${threadTs}`;
}

export function getSlackThreadContext(channel: string, threadTs: string): SlackThreadContext | null {
  return threadContextStore.get(getThreadContextKey(channel, threadTs)) || null;
}

export function updateSlackThreadContext(
  channel: string,
  threadTs: string,
  patch: Partial<SlackThreadContext>
) {
  const key = getThreadContextKey(channel, threadTs);
  const existing = threadContextStore.get(key) || {
    updatedAt: Date.now(),
    activeFiles: [],
    recentTools: [],
  };
  const mergedFiles = Array.from(new Set([...(existing.activeFiles || []), ...(patch.activeFiles || [])])).slice(-8);
  const mergedTools = Array.from(new Set([...(existing.recentTools || []), ...(patch.recentTools || [])])).slice(-10);

  const next: SlackThreadContext = {
    ...existing,
    ...patch,
    activeFiles: mergedFiles,
    recentTools: mergedTools,
    updatedAt: Date.now(),
  };

  threadContextStore.set(key, next);
  if (threadContextStore.size > MAX_THREAD_CONTEXTS) {
    const oldestKey = threadContextStore.keys().next().value;
    if (oldestKey) threadContextStore.delete(oldestKey);
  }
  return next;
}

export function formatThreadContextPromptBlock(ctx: SlackThreadContext | null): string {
  if (!ctx) return '';
  const parts: string[] = [];
  if (ctx.activeContact) parts.push(`Contacto activo en el hilo: ${ctx.activeContact}`);
  if (ctx.activeCompany) parts.push(`Empresa/Fondo activo: ${ctx.activeCompany}`);
  if (ctx.activeCampaignId) parts.push(`Campaña Brevo activa: #${ctx.activeCampaignId}`);
  if (ctx.activeFiles.length > 0) parts.push(`Archivos vistos en el hilo: ${ctx.activeFiles.join(', ')}`);
  if (ctx.recentTools.length > 0) parts.push(`Últimas acciones ejecutadas: ${ctx.recentTools.join(', ')}`);
  if (ctx.lastSummary) parts.push(`Último resultado clave: ${ctx.lastSummary}`);
  if (parts.length === 0) return '';
  return `\n[CONTEXTO ACTIVO DEL HILO — ÚSALO SI EL USUARIO RESPONDE CORTO COMO "SÍ", "DALE" O "HAZLO"]:\n• ${parts.join('\n• ')}\n`;
}

const TOOL_GROUPS = {
  crmCore: [
    'search_contacts',
    'create_or_update_contact',
    'get_crm_and_ghl_summary',
    'search_ghl_live',
    'list_tasks',
    'complete_task',
    'create_task',
    'add_contact_note',
    'schedule_dm_reminder',
    'query_honcho_memory',
  ],
  crmBatch: [
    'find_duplicates',
    'merge_duplicate_contacts',
    'batch_update_contacts_stage',
    'import_leads_from_slack_file',
    'list_contacts_by_platform',
    'cross_check_contact_ecosystem',
    'undo_last_crm_batch',
    'export_contacts_csv',
    'sync_brevo_bounces',
  ],
  brevoMailing: [
    'create_brevo_mailing_campaign',
    'schedule_or_update_brevo_campaign',
    'list_brevo_campaigns',
    'send_brevo_test_email',
    'get_brevo_campaign_engagement',
    'send_corporate_presentation',
    'send_followup_email',
    'batch_send_email',
  ],
  market: [
    'get_live_market_report',
    'compare_mining_peers',
    'get_ceoca_and_mining_news',
    'check_market_volume_anomalies',
    'search_external_mentions',
  ],
  webGitOps: [
    'audit_seo_page',
    'run_seo_radar_now',
    'get_web_intelligence_and_brevo',
    'get_system_health',
    'inspect_live_url',
    'github_list_files',
    'github_read_file',
    'github_patch_file',
    'github_upload_slack_file',
    'trigger_easypanel_deploy',
  ],
  roadshows: [
    'list_roadshows',
    'create_or_update_roadshow',
    'get_calendar_events',
    'create_calendar_event',
    'generate_meeting_minutes',
    'generate_ir_pdf_report',
    'create_social_draft',
  ],
  zeus: [
    'save_zeus_doctrine',
    'archive_zeus_doctrine',
    'list_zeus_doctrines',
    'review_agent_activity',
    'audit_ecosystem_consistency',
    'get_agent_alignment_score',
    'request_zeus_approval',
    'generate_ceo_qa_simulator',
    'get_filtered_peer_radar',
    'draft_as_ian_double',
    'get_agent_usage_stats',
  ],
  apollo: [
    'generate_or_edit_image',
    'generate_video_veo',
    'get_brand_kit',
    'save_brand_kit_rule',
    'save_brand_kit_asset',
  ],
  minutes: [
    'register_voice_profile',
    'list_voice_profiles',
    'process_meeting_audio',
    'create_task',
    'list_tasks',
    'save_zeus_doctrine',
    'send_followup_email',
    'batch_send_email',
  ],
  mioReadOnly: [
    'save_zeus_doctrine',
    'list_zeus_doctrines',
    'query_honcho_memory',
    'search_contacts',
    'get_crm_and_ghl_summary',
    'get_live_market_report',
    'compare_mining_peers',
    'get_ceoca_and_mining_news',
    'list_roadshows',
    'list_brevo_campaigns',
    'inspect_live_url',
  ],
};

/**
 * Filters the full 50+ tool list down to the relevant subset for the current channel/prompt,
 * reducing token overhead and improving tool-selection accuracy.
 */
export function selectToolsForSlackTurn<T extends { name: string }>(
  allDeclarations: T[],
  params: { channel: string; text: string; hasHtmlFile: boolean; hasImageOrVideo: boolean; hasSpreadsheet: boolean }
): T[] {
  const ch = String(params.channel || '');
  const lower = (params.text || '').toLowerCase();
  const allowed = new Set<string>();

  if (ch === SLACK_CHANNELS.mailing()) {
    TOOL_GROUPS.brevoMailing.forEach((t) => allowed.add(t));
    ['search_contacts', 'list_contacts_by_platform', 'sync_brevo_bounces', 'inspect_live_url'].forEach((t) => allowed.add(t));
  } else if (ch === SLACK_CHANNELS.apolloImages() || ch === SLACK_CHANNELS.apolloVideo()) {
    TOOL_GROUPS.apollo.forEach((t) => allowed.add(t));
  } else if (ch === SLACK_CHANNELS.minutes()) {
    TOOL_GROUPS.minutes.forEach((t) => allowed.add(t));
  } else if (ch === SLACK_CHANNELS.mio()) {
    TOOL_GROUPS.mioReadOnly.forEach((t) => allowed.add(t));
  } else if (ch === SLACK_CHANNELS.zeus()) {
    TOOL_GROUPS.zeus.forEach((t) => allowed.add(t));
    ['get_crm_and_ghl_summary', 'get_live_market_report', 'compare_mining_peers'].forEach((t) => allowed.add(t));
  } else if (ch === SLACK_CHANNELS.seo()) {
    TOOL_GROUPS.webGitOps.forEach((t) => allowed.add(t));
  } else if (ch === SLACK_CHANNELS.irReleases()) {
    TOOL_GROUPS.webGitOps.forEach((t) => allowed.add(t));
    ['generate_ir_pdf_report', 'send_corporate_presentation', 'create_brevo_mailing_campaign', 'list_brevo_campaigns'].forEach((t) => allowed.add(t));
  } else if (ch === SLACK_CHANNELS.leads() || ch === SLACK_CHANNELS.directory()) {
    TOOL_GROUPS.crmCore.forEach((t) => allowed.add(t));
    TOOL_GROUPS.crmBatch.forEach((t) => allowed.add(t));
  } else if (ch === SLACK_CHANNELS.roadshows()) {
    TOOL_GROUPS.roadshows.forEach((t) => allowed.add(t));
    ['search_contacts', 'create_or_update_contact', 'send_followup_email', 'send_corporate_presentation'].forEach((t) => allowed.add(t));
  } else if (ch === SLACK_CHANNELS.alerts()) {
    TOOL_GROUPS.webGitOps.forEach((t) => allowed.add(t));
    ['get_agent_usage_stats', 'audit_ecosystem_consistency'].forEach((t) => allowed.add(t));
  } else {
    // General channels (#olimpo-equipo, DMs, @mentions): route by intent keywords
    TOOL_GROUPS.crmCore.forEach((t) => allowed.add(t));
    if (params.hasHtmlFile || /brevo|mailing|blast|campa[ñn]a|correo|email|deck|presentaci[oó]n|follow-?up/i.test(lower)) {
      TOOL_GROUPS.brevoMailing.forEach((t) => allowed.add(t));
    }
    if (params.hasSpreadsheet || /lead|duplicad|import|csv|plataforma|ghl|rebote|bounce|lote|etapa/i.test(lower)) {
      TOOL_GROUPS.crmBatch.forEach((t) => allowed.add(t));
    }
    if (/acci[oó]n|bolsa|cgnt|cobre|oro|mercado|pares|peer|ceo\.ca|noticia|volumen|menci[oó]n/i.test(lower)) {
      TOOL_GROUPS.market.forEach((t) => allowed.add(t));
    }
    if (/seo|web|github|deploy|salud|server|easypanel|llms|index\.html|investors|news\.html|url/i.test(lower)) {
      TOOL_GROUPS.webGitOps.forEach((t) => allowed.add(t));
    }
    if (/roadshow|agenda|calendario|reuni[oó]n|minuta|pdf|social|linkedin|post/i.test(lower)) {
      TOOL_GROUPS.roadshows.forEach((t) => allowed.add(t));
    }
    if (/zeus|doctrina|ian|alineaci[oó]n|simulador|uso|estad[ií]stica/i.test(lower)) {
      TOOL_GROUPS.zeus.forEach((t) => allowed.add(t));
    }
    if (params.hasImageOrVideo || /apollo|imagen|foto|banner|logo|video|veo|brand|dise[ñn]o/i.test(lower)) {
      TOOL_GROUPS.apollo.forEach((t) => allowed.add(t));
    }
    // If nothing specific matched (short/ambiguous turn), include common IR + market + brevo tools
    if (allowed.size <= TOOL_GROUPS.crmCore.length) {
      ['get_live_market_report', 'send_corporate_presentation', 'list_brevo_campaigns', 'list_roadshows', 'generate_ir_pdf_report'].forEach((t) => allowed.add(t));
    }
  }

  const filtered = allDeclarations.filter((d) => allowed.has(d.name));
  return filtered.length > 0 ? filtered : allDeclarations;
}

/**
 * Selects Gemini 2.5 Pro for complex reasoning, code editing, Zeus doctrine, or multi-step audits,
 * and Gemini 2.5 Flash for fast operational turns.
 */
export function chooseGeminiModelForTurn(params: {
  channel: string;
  text: string;
  hasMultimodal: boolean;
}): 'gemini-3.1-pro-preview' | 'gemini-2.5-flash' {
  const ch = String(params.channel || '');
  const lower = (params.text || '').toLowerCase();
  if (
    ch === SLACK_CHANNELS.zeus() ||
    ch === SLACK_CHANNELS.seo() ||
    ch === SLACK_CHANNELS.irReleases() ||
    ch === SLACK_CHANNELS.minutes() ||
    ch === SLACK_CHANNELS.mio() ||
    /audita|auditor[ií]a|seo|github|parchea|corrige|implementa|doctrina|estrateg|simulador|compara|ecosistema|consistencia/i.test(lower)
  ) {
    return 'gemini-3.1-pro-preview';
  }
  return 'gemini-2.5-flash';
}
