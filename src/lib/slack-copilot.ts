import { GoogleGenerativeAI, SchemaType } from '@google/generative-ai';
import { jsPDF } from 'jspdf';
import * as XLSX from 'xlsx';
import { prisma } from '@/lib/prisma';
import { COPPER_GIANT_TENANT_ID } from '@/lib/auth';
import { parseCardImage } from '@/lib/card-ocr';
import { getCopperFactsPromptBlock } from '@/lib/copper-facts';
import { getGhlConfig, getGhlEcosystemSummary, ghlFetch, syncContactToBrevo, upsertContactToGhl } from '@/lib/ghl';
import { getCopperFactsSSOT } from '@/lib/copper-facts';
import { githubListFiles, githubPatchFile, githubReadFile, githubUploadBinary, triggerEasyPanelDeploy } from '@/lib/github-remote-ops';
import {
  archiveZeusDoctrine,
  auditEcosystemConsistency,
  checkRedLines,
  computeAgentAlignmentScore,
  getActiveZeusDoctrinesBlock,
  listZeusDoctrines,
  reportDeviationToZeus,
  reviewRecentAgentActivity,
  saveZeusDoctrine,
} from '@/lib/zeus-doctrine';
import {
  addSlackReaction,
  downloadSlackFile,
  fetchSlackMessage,
  fetchSlackThreadFiles,
  fetchSlackThreadHistory,
  getSlackUserInfo,
  notifySlackLeads,
  postSlackMessage,
  removeSlackReaction,
  SLACK_CHANNELS,
  updateSlackMessage,
  uploadSlackFile,
} from '@/lib/slack-client';
import {
  chooseGeminiModelForTurn,
  selectToolsForSlackTurn,
  updateSlackThreadContext,
} from '@/lib/slack-intelligence';
import { getHybridMemoryPromptBlock, queryHonchoPeerMemory, recordTurnToHybridMemory } from '@/lib/honcho-memory';
import {
  listTeamVoiceProfiles,
  processMeetingAudioWithVoices,
  registerTeamVoiceProfile,
} from '@/lib/voice-minutes';
import {
  batchSendEmailWithSafety,
  checkMarketVolumeAnomalies,
  crossCheckContactEcosystem,
  enrichCompanyProfile,
  getAgentUsageStats,
  searchExternalMentions,
  syncBrevoBouncesToCrm,
  undoLastCrmBatchAction,
} from '@/lib/slack-skills';
import {
  COPPER_GIANT_BRAND_KIT,
  FORMAT_PRESETS,
  generateOrEditImageNanoBanana,
  generateVideoWithVeo,
  getBrandKitCustomRules,
  saveBrandKitRule,
  saveBrandKitVisualAsset,
} from '@/lib/apollo-studio';
import {
  createBrevoMailingCampaign,
  listBrevoCampaigns,
  scheduleOrUpdateBrevoCampaign,
  sendBrevoTestEmail,
} from '@/lib/brevo-mailing';

const OLYMPIC_AGENTS = {
  ZEUS: { name: 'Zeus · Dirección Estratégica', iconEmoji: ':zap:', tag: '⚡ Zeus' },
  HERMES: { name: 'Hermes · Orquestador & Tareas', iconEmoji: ':sparkles:', tag: '🪽 Hermes' },
  ATHENA: { name: 'Athena · Doctrina & NI 43-101', iconEmoji: ':owl:', tag: '🦉 Athena' },
  THEMIS: { name: 'Themis · QA & Precisión', iconEmoji: ':scales:', tag: '⚖️ Themis' },
  ARGUS: { name: 'Argus · Vigilante de Mercados', iconEmoji: ':eye:', tag: '👁️ Argus' },
  PROMETHEUS: { name: 'Prometheus · Inteligencia & Benchmarking', iconEmoji: ':fire:', tag: '🔥 Prometheus' },
  IRIS: { name: 'Iris · Comunicaciones & Social', iconEmoji: ':rainbow:', tag: '🌈 Iris' },
  HEPHAESTUS: { name: 'Hephaestus · Ingeniería & Infraestructura', iconEmoji: ':hammer:', tag: '🔨 Hephaestus' },
  PLUTUS: { name: 'Plutus · Investor Relations', iconEmoji: ':gem:', tag: '💎 Plutus' },
  DEMETER: { name: 'Demeter · ESG & Sostenibilidad', iconEmoji: ':herb:', tag: '🌿 Demeter' },
  APOLLO: { name: 'Apollo · Arte & Creación Visual', iconEmoji: ':sunny:', tag: '☀️ Apollo' },
  CHRONOS: { name: 'Chronos · Agenda & Recordatorios', iconEmoji: ':hourglass_flowing_sand:', tag: '⏳ Chronos' },
  METIS: { name: 'Metis · Jefa de Despacho', iconEmoji: ':classical_building:', tag: '🏛️ Metis' },
} as const;

type AgentKey = keyof typeof OLYMPIC_AGENTS;

function resolveInterveningAgents(rawText: string, calledTools: string[], forceZeus = false, forceApollo = false): { primary: typeof OLYMPIC_AGENTS[AgentKey]; summary: string } {
  const keys = new Set<AgentKey>();
  const lower = rawText.toLowerCase();

  if (forceZeus) {
    keys.add('ZEUS');
  }
  if (forceApollo) {
    keys.add('APOLLO');
  }

  for (const t of calledTools) {
    if (['generate_or_edit_image', 'generate_video_veo', 'get_brand_kit', 'save_brand_kit_rule', 'save_brand_kit_asset'].includes(t)) {
      keys.add('APOLLO');
    }
    if (['save_zeus_doctrine', 'archive_zeus_doctrine', 'list_zeus_doctrines', 'review_agent_activity', 'audit_ecosystem_consistency', 'get_agent_alignment_score', 'request_zeus_approval', 'generate_ceo_qa_simulator', 'draft_as_ian_double'].includes(t)) {
      keys.add('ZEUS');
    }
    if (['get_filtered_peer_radar'].includes(t)) {
      keys.add('ZEUS');
      keys.add('ARGUS');
      keys.add('PROMETHEUS');
    }
    if (['generate_ir_pdf_report', 'send_corporate_presentation', 'get_brevo_campaign_engagement', 'search_ghl_live'].includes(t)) {
      keys.add('PLUTUS');
    }
    if (['get_live_market_report', 'get_ceoca_and_mining_news'].includes(t)) {
      keys.add('ARGUS');
    }
    if (['compare_mining_peers', 'get_web_intelligence_and_brevo'].includes(t)) {
      keys.add('PROMETHEUS');
    }
    if (['get_system_health', 'github_list_files', 'github_read_file', 'github_patch_file', 'github_upload_slack_file', 'trigger_easypanel_deploy', 'inspect_live_url'].includes(t)) {
      keys.add('HEPHAESTUS');
    }
    if (['run_seo_radar_now'].includes(t)) {
      keys.add('ARGUS');
      keys.add('HEPHAESTUS');
    }
    if (['find_duplicates', 'merge_duplicate_contacts'].includes(t)) {
      keys.add('THEMIS');
    }
    if (['create_social_draft'].includes(t)) {
      keys.add('IRIS');
    }
    if (['get_calendar_events', 'create_calendar_event', 'list_roadshows', 'create_or_update_roadshow', 'schedule_dm_reminder', 'process_meeting_audio'].includes(t)) {
      keys.add('CHRONOS');
    }
    if (['send_corporate_presentation', 'send_followup_email', 'get_brevo_campaign_engagement', 'import_leads_from_slack_file', 'list_contacts_by_platform', 'batch_send_email', 'cross_check_contact_ecosystem', 'create_brevo_mailing_campaign', 'schedule_or_update_brevo_campaign', 'list_brevo_campaigns', 'send_brevo_test_email'].includes(t)) {
      keys.add('PLUTUS');
    }
    if (['import_leads_from_slack_file', 'list_contacts_by_platform', 'undo_last_crm_batch', 'cross_check_contact_ecosystem'].includes(t)) {
      keys.add('HERMES');
    }
    if (['sync_brevo_bounces'].includes(t)) {
      keys.add('THEMIS');
      keys.add('PLUTUS');
    }
    if (['check_market_volume_anomalies', 'search_external_mentions'].includes(t)) {
      keys.add('ARGUS');
    }
    if (['get_agent_usage_stats'].includes(t)) {
      keys.add('METIS');
    }
    if (['generate_meeting_minutes', 'get_crm_and_ghl_summary', 'process_meeting_audio', 'register_voice_profile', 'list_voice_profiles'].includes(t)) {
      keys.add('METIS');
    }
    if (['search_contacts', 'create_or_update_contact', 'batch_update_contacts_stage', 'list_tasks', 'complete_task', 'create_task', 'add_contact_note', 'export_contacts_csv'].includes(t)) {
      keys.add('HERMES');
    }
  }

  if (/\bzeus\b|estrategia|ceo|decisi[oó]n/i.test(lower)) keys.add('ZEUS');
  if (/\bathena\b|mocoa|ni\s*43-101|doctrina|geolog/i.test(lower)) keys.add('ATHENA');
  if (/\bthemis\b|duplicad|calidad|valida|auditor/i.test(lower)) keys.add('THEMIS');
  if (/\bargus\b|acci[oó]n|acciones|bolsa|cgnt|ceo\.ca|noticias|mercado/i.test(lower)) keys.add('ARGUS');
  if (/\bprometheus\b|pares|benchmark|competencia|web/i.test(lower)) keys.add('PROMETHEUS');
  if (/\biris\b|social|linkedin|twitter|traduc|copy|post/i.test(lower)) keys.add('IRIS');
  if (/\bhephaestus\b|salud|servidor|infra|deploy|backup/i.test(lower)) keys.add('HEPHAESTUS');
  if (/\bplutus\b|inversor|brevo|ghl|presentaci[oó]n|deck|pdf/i.test(lower)) keys.add('PLUTUS');
  if (/\bdemeter\b|esg|comunidad|putumayo|ambiental|sostenib/i.test(lower)) keys.add('DEMETER');
  if (/\bapollo\b|dise[ñn]o|imagen|figma|visual|l[áa]mina/i.test(lower)) keys.add('APOLLO');
  if (/\bchronos\b|agenda|reuni[oó]n|calendario|roadshow|recu[eé]rdame/i.test(lower)) keys.add('CHRONOS');
  if (/\bmetis\b|minuta|resumen|briefing|despacho/i.test(lower)) keys.add('METIS');

  if (keys.size === 0) keys.add('HERMES');

  const ordered = Array.from(keys);
  const primaryKey = ordered[0];
  return {
    primary: OLYMPIC_AGENTS[primaryKey],
    summary: ordered.map((k) => OLYMPIC_AGENTS[k].tag).join(' + '),
  };
}

function formatForSlackMrkdwn(text: string): string {
  // #3 Filter accidental internal tool names before posting to Slack
  const cleaned = text.replace(
    /`?\b(search_contacts|create_or_update_contact|get_crm_and_ghl_summary|find_duplicates|create_task|create_social_draft|generate_ir_pdf_report|list_roadshows|get_live_market_report|send_corporate_presentation|get_web_intelligence_and_brevo|audit_seo_page|get_calendar_events|create_calendar_event|search_ghl_live|get_system_health|list_tasks|complete_task|add_contact_note|get_ceoca_and_mining_news|compare_mining_peers|export_contacts_csv|generate_meeting_minutes|schedule_dm_reminder|get_brevo_campaign_engagement|github_list_files|github_read_file|github_patch_file|trigger_easypanel_deploy|run_seo_radar_now|github_upload_slack_file|merge_duplicate_contacts|batch_update_contacts_stage|create_or_update_roadshow|send_followup_email|inspect_live_url|save_zeus_doctrine|archive_zeus_doctrine|list_zeus_doctrines|review_agent_activity|audit_ecosystem_consistency|get_agent_alignment_score|request_zeus_approval|generate_ceo_qa_simulator|get_filtered_peer_radar|draft_as_ian_double|import_leads_from_slack_file|list_contacts_by_platform|cross_check_contact_ecosystem|sync_brevo_bounces|batch_send_email|undo_last_crm_batch|check_market_volume_anomalies|search_external_mentions|get_agent_usage_stats|create_brevo_mailing_campaign|schedule_or_update_brevo_campaign|list_brevo_campaigns|send_brevo_test_email)\b`?/g,
    'el sistema'
  );
  return cleaned
    .replace(/\*\*(.+?)\*\*/g, '*$1*')
    .replace(/^#{1,6}\s+(.+)$/gm, '*$1*')
    .replace(/^\*\s+/gm, '• ');
}

const geminiKey = process.env.GEMINI_API_KEY || '';
const genAI = geminiKey ? new GoogleGenerativeAI(geminiKey) : null;

async function auditSlackAction(action: string, description: string, metadata: Record<string, any>) {
  await prisma.systemAuditLog
    .create({
      data: {
        action,
        description: description.slice(0, 500),
        metadata: JSON.stringify(metadata),
      },
    })
    .catch(() => {});
}

async function resolveCrmRole(userInfo: { name: string; email?: string }): Promise<string> {
  if (!userInfo.email && !userInfo.name) return 'TEAM_MEMBER';
  const dbUser = await prisma.user
    .findFirst({
      where: {
        OR: [
          ...(userInfo.email ? [{ email: userInfo.email }] : []),
          { name: { contains: userInfo.name.split(' ')[0] } },
        ],
      },
      select: { role: true },
    })
    .catch(() => null);
  return dbUser?.role || 'TEAM_MEMBER';
}

/** Handles 📌 / 🧠 (Doctrine memory) and 🚀 (Social post approval) reactions in Slack */
export async function handleSlackReaction(event: {
  reaction?: string;
  user?: string;
  item?: { type?: string; channel?: string; ts?: string };
}) {
  const reaction = String(event.reaction || '');
  if (!['pushpin', 'brain', 'rocket', 'white_check_mark', '+1'].includes(reaction)) return;
  if (event.item?.type !== 'message' || !event.item.channel || !event.item.ts) return;

  const [msg, userInfo] = await Promise.all([
    fetchSlackMessage(event.item.channel, event.item.ts),
    getSlackUserInfo(event.user),
  ]);
  if (!msg?.text) return;

  // #8 Emoji approval (✅ / 👍) on a bot proposal/draft triggers execution in that thread
  if (reaction === 'white_check_mark' || reaction === '+1') {
    const looksLikeBotProposal = msg.text.includes('Intervención:') || /Para:|Asunto:|Propuesta|¿Confirmo|aprueb/i.test(msg.text);
    if (!looksLikeBotProposal) return;
    await handleSlackMessageEvent({
      channel: event.item.channel,
      user: event.user,
      text: 'Aprobado por reacción ✅: ejecuta la acción, envío o parche propuesto en tu mensaje anterior.',
      ts: `${event.item.ts}_approved_${Date.now()}`,
      thread_ts: event.item.ts,
      type: 'message',
    });
    return;
  }

  // Idea 8: Approve & schedule social copy in #ia-contenido-social with 🚀
  if (reaction === 'rocket') {
    const cleanContent = msg.text.replace(/<@[A-Z0-9]+>/g, '').trim();
    const firstLine = cleanContent.split('\n')[0].replace(/[*_`]/g, '').slice(0, 80) || 'Post aprobado desde Slack';
    await prisma.socialPost
      .create({
        data: {
          tenantId: COPPER_GIANT_TENANT_ID,
          title: firstLine,
          content: cleanContent,
          platforms: 'x,linkedin',
          scheduledDate: new Date(Date.now() + 2 * 60 * 60 * 1000),
          status: 'scheduled',
          authorName: userInfo.name,
        },
      })
      .catch(() => {});
    await auditSlackAction('SLACK_SOCIAL_APPROVED', `[${userInfo.name} via :rocket:] ${firstLine}`, {
      channel: event.item.channel,
      ts: event.item.ts,
    });
    await addSlackReaction({ channel: event.item.channel, timestamp: event.item.ts, name: 'white_check_mark' });
    return;
  }

  let learned = msg.text.slice(0, 500);
  if (genAI) {
    try {
      const model = genAI.getGenerativeModel({ model: 'gemini-2.5-flash' });
      const res = await model.generateContent(
        `Resume en 1-2 oraciones claras la regla, aprendizaje o decisión corporativa contenida en este mensaje de Slack:\n"${msg.text}"`
      );
      const out = res.response.text()?.trim();
      if (out) learned = out.slice(0, 500);
    } catch {}
  }

  await auditSlackAction('SLACK_METHOD_LEARNED', `[${userInfo.name} via :${reaction}:] ${learned}`, {
    channel: event.item.channel,
    ts: event.item.ts,
    reaction,
  });

  try {
    let folder = await prisma.mediaFolder.findFirst({ where: { name: 'Doctrina Olimpo' } });
    if (!folder) {
      folder = await prisma.mediaFolder.create({
        data: { name: 'Doctrina Olimpo', color: '#FF002C', isSystem: true, tenantId: COPPER_GIANT_TENANT_ID },
      });
    }
    const fileName = `Slack_${new Date().toISOString().slice(0, 10)}_${event.item.ts}.txt`;
    await prisma.mediaFile.create({
      data: {
        tenantId: COPPER_GIANT_TENANT_ID,
        folderId: folder.id,
        name: fileName,
        originalName: fileName,
        url: '',
        mimeType: 'text/plain',
        size: Buffer.byteLength(learned, 'utf8'),
        aiCategory: 'Doctrina Slack',
        aiSummary: learned,
      },
    });
  } catch {}

  await addSlackReaction({ channel: event.item.channel, timestamp: event.item.ts, name: 'white_check_mark' });
}

/** Handles image business-card OCR & audio voice notes uploaded directly in Slack */
async function handleSlackFiles(
  files: any[],
  channel: string,
  threadTs: string,
  senderName: string,
  captionText: string
): Promise<boolean> {
  let handled = false;

  for (const file of files) {
    const mime = String(file.mimetype || '').toLowerCase();
    const name = String(file.name || '').toLowerCase();
    const downloadUrl = file.url_private_download || file.url_private;
    if (!downloadUrl) continue;

    // 1. Business Card Image OCR
    if (mime.startsWith('image/') || /\.(jpg|jpeg|png|webp)$/.test(name)) {
      handled = true;
      const buf = await downloadSlackFile(downloadUrl);
      if (!buf) {
        await postSlackMessage({ channel, threadTs, text: '⚠️ No pude descargar la imagen desde Slack.' });
        continue;
      }

      const ocr = await parseCardImage(buf, senderName);
      const cleanEmail = ocr.email?.trim().toLowerCase() || null;
      const cleanPhone = ocr.phone?.replace(/[^\d+]/g, '') || null;

      const existing = await prisma.contact.findFirst({
        where: {
          OR: [
            ...(cleanEmail ? [{ email: cleanEmail }] : []),
            ...(cleanPhone ? [{ phone: cleanPhone }] : []),
          ],
        },
      });

      if (existing) {
        await postSlackMessage({
          channel,
          threadTs,
          text:
            `📇 *Tarjeta escaneada (ya existía en CRM):*\n` +
            `• *Nombre:* ${existing.name}\n` +
            `• *Empresa:* ${existing.company || ocr.company || 'N/A'}\n` +
            `• *Email:* ${existing.email || cleanEmail || 'N/A'} | *Tel:* ${existing.phone || cleanPhone || 'N/A'}\n` +
            `• *Etapa:* ${existing.stage}`,
        });
        continue;
      }

      const contact = await prisma.contact.create({
        data: {
          tenantId: COPPER_GIANT_TENANT_ID,
          name: ocr.name || 'Contacto Tarjeta Slack',
          company: ocr.company,
          title: ocr.title,
          email: cleanEmail,
          phone: cleanPhone,
          location: ocr.location,
          investorType: 'HNW investor',
          stage: 'Interested - early',
          source: 'Slack Card OCR',
          notes: captionText || `Escaneado en Slack por ${senderName}`,
          leadScore: 35,
          timelineActivities: {
            create: {
              type: 'NOTE',
              title: 'Tarjeta Escaneada en Slack',
              description: `OCR automático por ${senderName}. Texto: ${ocr.rawText.slice(0, 300)}`,
            },
          },
        },
      });

      Promise.allSettled([upsertContactToGhl(contact), syncContactToBrevo(contact)]).catch(() => {});
      await notifySlackLeads(
        `📇 *Nuevo Lead por Tarjeta OCR (Slack)*\n• *Nombre:* ${contact.name}\n• *Empresa:* ${contact.company || 'N/A'}\n• *Email:* ${contact.email || 'N/A'}\n• *Captado por:* ${senderName}`
      );
      await postSlackMessage({
        channel,
        threadTs,
        text:
          `✅ *Tarjeta procesada y sincronizada (CRM + GHL + Brevo):*\n` +
          `• *Nombre:* ${contact.name}\n` +
          `• *Cargo:* ${contact.title || 'N/A'} | *Empresa:* ${contact.company || 'N/A'}\n` +
          `• *Email:* ${contact.email || 'N/A'} | *Tel:* ${contact.phone || 'N/A'}\n` +
          `• *Ubicación:* ${contact.location || 'N/A'}`,
      });
    }

    // 2. Voice Note Transcription & Summary
    if (mime.startsWith('audio/') || /\.(ogg|mp3|m4a|wav|webm)$/.test(name)) {
      handled = true;
      const buf = await downloadSlackFile(downloadUrl);
      if (!buf || !genAI) {
        await postSlackMessage({ channel, threadTs, text: '⚠️ No pude procesar el audio en este momento.' });
        continue;
      }

      try {
        const model = genAI.getGenerativeModel({ model: 'gemini-2.5-flash' });
        const result = await model.generateContent([
          {
            inlineData: {
              mimeType: mime || 'audio/mp4',
              data: buf.toString('base64'),
            },
          },
          {
            text: `Transcribe esta nota de voz de reunión/inversor y devuelve SOLO JSON válido:
{
  "transcript": "transcripción fiel",
  "summary": "resumen ejecutivo de 2 líneas",
  "sentiment": "positivo | neutral | negativo",
  "contactName": "nombre de persona o empresa mencionada o null",
  "actionItem": "tarea de seguimiento si aplica o null"
}`,
          },
        ]);
        const txt = result.response.text() || '';
        const match = txt.match(/\{[\s\S]*\}/);
        const parsed = match ? JSON.parse(match[0]) : { transcript: txt, summary: txt, sentiment: 'neutral' };

        if (parsed.contactName) {
          const matchedContact = await prisma.contact.findFirst({
            where: {
              OR: [
                { name: { contains: String(parsed.contactName) } },
                { company: { contains: String(parsed.contactName) } },
              ],
            },
          });
          if (matchedContact) {
            await prisma.timelineActivity.create({
              data: {
                contactId: matchedContact.id,
                type: 'MEETING_NOTE',
                title: `Nota de Voz Slack (${parsed.sentiment || 'neutral'})`,
                description: `${parsed.summary}\n\nTranscripción: ${String(parsed.transcript || '').slice(0, 600)}`,
              },
            });
          }
        }

        if (parsed.actionItem) {
          await prisma.task.create({
            data: {
              title: `[Audio Slack] ${String(parsed.actionItem).slice(0, 120)}`,
              description: `Nota de voz de ${senderName}: ${parsed.summary}`,
              priority: 'High',
              dueDate: new Date(Date.now() + 24 * 60 * 60 * 1000),
            },
          });
        }

        await postSlackMessage({
          channel,
          threadTs,
          text:
            `🎙️ *Nota de voz procesada (${parsed.sentiment || 'neutral'}):*\n` +
            `• *Resumen:* ${parsed.summary}\n` +
            (parsed.actionItem ? `• *Tarea creada:* ${parsed.actionItem}\n` : '') +
            `• *Transcripción:* _${String(parsed.transcript || '').slice(0, 400)}_`,
        });
      } catch (err: any) {
        await postSlackMessage({ channel, threadTs, text: `⚠️ Error transcribiendo audio: ${err?.message}` });
      }
    }
  }

  return handled;
}

async function generateAndUploadIrPdf(channel: string, threadTs: string): Promise<string> {
  const [totalContacts, totalDeals, pendingTasks, topInvestors] = await Promise.all([
    prisma.contact.count(),
    prisma.deal.count(),
    prisma.task.count({ where: { status: { not: 'COMPLETED' } } }),
    prisma.contact.findMany({
      orderBy: { leadScore: 'desc' },
      take: 10,
      select: { name: true, company: true, investorType: true, stage: true, leadScore: true },
    }),
  ]);

  const doc = new jsPDF();
  doc.setFontSize(18);
  doc.text('Copper Giant Resources Corp. - IR CRM Report', 14, 20);
  doc.setFontSize(10);
  doc.text(`Generated: ${new Date().toISOString()} | TSXV: CGNT | OTCQX: CGNRF`, 14, 28);
  doc.setFontSize(12);
  doc.text(`Total Contacts: ${totalContacts}   |   Deals: ${totalDeals}   |   Pending Tasks: ${pendingTasks}`, 14, 40);
  doc.text('Top 10 Priority Investors:', 14, 52);

  let y = 60;
  doc.setFontSize(9);
  topInvestors.forEach((inv, idx) => {
    doc.text(
      `${idx + 1}. ${inv.name} (${inv.company || 'N/A'}) - ${inv.investorType} | ${inv.stage} | Score: ${inv.leadScore}`,
      14,
      y
    );
    y += 7;
  });

  const pdfBuf = Buffer.from(doc.output('arraybuffer'));
  const up = await uploadSlackFile({
    channel,
    threadTs,
    filename: `CopperGiant_IR_Report_${new Date().toISOString().slice(0, 10)}.pdf`,
    contentBuffer: pdfBuf,
    title: 'Copper Giant IR Executive Report',
    initialComment: '📄 Aquí tienes el reporte ejecutivo IR actualizado en PDF.',
  });

  return up.ok ? 'PDF generado y subido al hilo de Slack.' : `Error subiendo PDF: ${up.error}`;
}

const RADIO_STATIONS = [
  { keys: ['focus', 'concentracion', 'concentración', 'estudio', 'deep', 'deep focus'], label: '🧠 Modo Deep Focus — Ambient Study Mix', url: 'https://www.youtube.com/watch?v=4GnVDPD01as' },
  { keys: ['chill', 'relax', 'lofi', 'tranquilo', 'cafe', 'café'], label: '☕ Modo Chill — Lofi Hip Hop Beats', url: 'https://www.youtube.com/watch?v=n61ULEU7CO0' },
  { keys: ['energia', 'energía', 'activo', 'productivo', 'synthwave', 'coding'], label: '⚡ Modo Energía — 2049 Synthwave Mix', url: 'https://www.youtube.com/watch?v=S10zEFq_wmg' },
  { keys: ['ejecutivo', 'elegante', 'jazz', 'lounge', 'reunion', 'reunión'], label: '🎩 Modo Ejecutivo — Smooth Piano Jazz', url: 'https://www.youtube.com/watch?v=MYPVQccHhAQ' },
  { keys: ['motivacion', 'motivación', 'viernes', 'rock', 'power', 'arriba'], label: '🔥 Modo Motivación — Classic Rock Instrumental', url: 'https://www.youtube.com/watch?v=Wtw0EiiARVg' },
  { keys: ['calma', 'estres', 'estrés', 'piano', 'paz', 'suave'], label: '🌊 Modo Calma — Relaxing Piano & Ambient', url: 'https://www.youtube.com/watch?v=3NycM9lYdRI' },
  { keys: ['flow', 'nocturno', 'house', 'electronica', 'electrónica'], label: '🚀 Modo Flow — Chill Deep House Mix', url: 'https://www.youtube.com/watch?v=kLf3drTRhks' },
  { keys: ['positivo', 'feliz', 'alegre', 'mañana', 'buena vibra', 'vibra'], label: '☀️ Modo Buena Vibra — Slow Mornings Jazzy Beats', url: 'https://www.youtube.com/watch?v=d0MeskbA0ec' },
  { keys: ['afrobeat', 'afrobeats', 'afro', 'afrobeat vibes', 'vibes'], label: '🌴 Modo Afrobeat Vibes — African Lofi & Afrobeats Chill Mix', url: 'https://www.youtube.com/watch?v=DfilDGIIuKE' },
  { keys: ['latin', 'latino', 'latina', 'latin music', 'reggaeton', 'tropical', 'salsa', 'bachata'], label: '💃 Modo Latin Music — LoFi Reggaeton & Chill Latin Beats', url: 'https://www.youtube.com/watch?v=bmvedkokyMc' },
];

async function searchYouTubeTrack(query: string): Promise<{ title: string; url: string } | null> {
  try {
    const res = await fetch(`https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
      },
    });
    if (!res.ok) return null;
    const html = await res.text();
    const match = html.match(/"videoRenderer":\{"videoId":"([a-zA-Z0-9_-]{11})"[\s\S]*?"title":\{"runs":\[\{"text":"([^"]+)"/);
    if (!match) {
      const idOnly = html.match(/"videoId":"([a-zA-Z0-9_-]{11})"/);
      if (!idOnly) return null;
      return { title: query, url: `https://www.youtube.com/watch?v=${idOnly[1]}` };
    }
    return { title: match[2], url: `https://www.youtube.com/watch?v=${match[1]}` };
  } catch {
    return null;
  }
}

const RADIO_URL = 'https://copper-giant-crm-3-ockham.wu48i0.easypanel.host/radio';

function extractYouTubeId(url: string): string | null {
  const m = url.match(/(?:v=|youtu\.be\/)([a-zA-Z0-9_-]{11})/);
  return m ? m[1] : null;
}

async function postDjTrackWithRadioButton(channel: string, label: string, url: string, requester: string) {
  const videoId = extractYouTubeId(url);
  if (videoId) {
    await auditSlackAction('RADIO_TRACK', `${label} (${requester})`, {
      videoId,
      title: label,
      url,
      requestedBy: requester,
    });
  }

  await postSlackMessage({
    channel,
    text: `${label} — Pedido de ${requester}\n${url}`,
    blocks: [
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `🎧 *DJ Olimpo (Pedido de ${requester}):*\n*${label}*\n${url}`,
        },
        accessory: {
          type: 'button',
          text: {
            type: 'plain_text',
            text: '📻 Abrir Radio en Vivo',
            emoji: true,
          },
          url: RADIO_URL,
          action_id: 'open_live_radio',
        },
      },
    ],
  });
}

async function handleSlackDjRequest(rawText: string, channel: string, requester: string) {
  const cleaned = rawText
    .replace(/^(olimpo|dj|pon|reproduce|busca|pide|toca|cambia|quiero escuchar|ponme)\s+/i, '')
    .trim();
  const lower = cleaned.toLowerCase();

  if (!cleaned || ['emisora', 'radio', 'cambia', 'siguiente', 'random', 'aleatorio', 'musica', 'música'].includes(lower)) {
    const pick = RADIO_STATIONS[Math.floor(Math.random() * RADIO_STATIONS.length)];
    await postDjTrackWithRadioButton(channel, pick.label, pick.url, requester);
    return;
  }

  const preset = RADIO_STATIONS.find((s) => s.keys.some((k) => lower === k || lower === `modo ${k}` || lower === `${k} radio`));
  if (preset) {
    await postDjTrackWithRadioButton(channel, preset.label, preset.url, requester);
    return;
  }

  const found = await searchYouTubeTrack(cleaned);
  if (found) {
    await postDjTrackWithRadioButton(channel, found.title, found.url, requester);
  } else {
    const fallback = RADIO_STATIONS[0];
    await postDjTrackWithRadioButton(channel, `${fallback.label} (Sin resultado exacto para "${cleaned}")`, fallback.url, requester);
  }
}

function parseSpreadsheetBuffer(buf: Buffer): {
  sheetName: string;
  totalRows: number;
  headers: string[];
  rows: Record<string, any>[];
} | null {
  try {
    const wb = XLSX.read(buf, { type: 'buffer', cellDates: true });
    const sheetName = wb.SheetNames?.[0];
    if (!sheetName) return null;
    const sheet = wb.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json<Record<string, any>>(sheet, { defval: '' });
    const headers = rows.length > 0 ? Object.keys(rows[0]) : [];
    return { sheetName, totalRows: rows.length, headers, rows };
  } catch {
    return null;
  }
}

async function extractSlackAttachmentsForGemini(files: any[]): Promise<{
  textBlocks: string[];
  multimodalParts: Array<{ inlineData: { mimeType: string; data: string } }>;
  latestUploadedHtml: { name: string; content: string } | null;
  latestUploadedAudio: { name: string; buffer: Buffer; mimeType: string } | null;
}> {
  const textBlocks: string[] = [];
  const multimodalParts: Array<{ inlineData: { mimeType: string; data: string } }> = [];
  let latestUploadedHtml: { name: string; content: string } | null = null;
  let latestUploadedAudio: { name: string; buffer: Buffer; mimeType: string } | null = null;

  for (const file of files) {
    const mime = String(file.mimetype || '').toLowerCase();
    const name = String(file.name || file.title || 'archivo');
    const lowerName = name.toLowerCase();
    const downloadUrl = file.url_private_download || file.url_private;
    if (!downloadUrl) continue;

    const buf = await downloadSlackFile(downloadUrl);
    if (!buf) continue;

    const isSpreadsheet =
      mime.includes('spreadsheet') ||
      mime.includes('excel') ||
      /\.(xlsx|xls|ods)$/i.test(lowerName);

    if (isSpreadsheet) {
      const parsed = parseSpreadsheetBuffer(buf);
      if (parsed) {
        const previewRows = parsed.rows.slice(0, 35);
        textBlocks.push(
          `=== HOJA DE CÁLCULO ADJUNTA: ${name} (Hoja: ${parsed.sheetName}, Total filas: ${parsed.totalRows}, Columnas: ${parsed.headers.join(', ')}) ===\n` +
            JSON.stringify(previewRows, null, 2).slice(0, 45000)
        );
      } else {
        textBlocks.push(`[Archivo Excel adjunto no legible: ${name}]`);
      }
      continue;
    }

    const isTextLike =
      mime.startsWith('text/') ||
      mime === 'application/json' ||
      /\.(md|markdown|txt|csv|json|xml|yaml|yml|log|ts|js|py|html)$/i.test(lowerName);

    if (isTextLike) {
      const fullText = buf.toString('utf8');
      if (/\.(html|htm)$/i.test(lowerName) || mime === 'text/html') {
        latestUploadedHtml = { name, content: fullText };
      }
      const content = fullText.slice(0, 60000);
      textBlocks.push(`=== ARCHIVO ADJUNTO: ${name} (${mime || 'text/plain'}) ===\n${content}`);
      continue;
    }

    const isSupportedBinary =
      mime === 'application/pdf' ||
      lowerName.endsWith('.pdf') ||
      mime.startsWith('image/') ||
      mime.startsWith('audio/') ||
      mime.startsWith('video/') ||
      /\.(png|jpg|jpeg|webp|gif|mp3|ogg|m4a|wav|webm|mp4|mov)$/i.test(lowerName);

    if (isSupportedBinary && buf.length <= 18 * 1024 * 1024) {
      let resolvedMime = mime;
      if (!resolvedMime) {
        if (lowerName.endsWith('.pdf')) resolvedMime = 'application/pdf';
        else if (lowerName.endsWith('.mp4')) resolvedMime = 'video/mp4';
        else if (lowerName.endsWith('.mov')) resolvedMime = 'video/quicktime';
        else if (lowerName.endsWith('.mp3')) resolvedMime = 'audio/mpeg';
        else if (lowerName.endsWith('.m4a')) resolvedMime = 'audio/mp4';
        else if (lowerName.endsWith('.ogg')) resolvedMime = 'audio/ogg';
        else if (lowerName.endsWith('.png')) resolvedMime = 'image/png';
        else resolvedMime = 'image/jpeg';
      }
      if (resolvedMime.startsWith('audio/') || /\.(mp3|m4a|ogg|wav|webm)$/i.test(lowerName)) {
        latestUploadedAudio = { name, buffer: buf, mimeType: resolvedMime };
      }
      multimodalParts.push({
        inlineData: { mimeType: resolvedMime, data: buf.toString('base64') },
      });
      textBlocks.push(`[Archivo multimedia adjunto: ${name} (${resolvedMime})]`);
    }
  }

  return { textBlocks, multimodalParts, latestUploadedHtml, latestUploadedAudio };
}

export async function handleSlackMessageEvent(event: {
  channel: string;
  channel_type?: string;
  user?: string;
  bot_id?: string;
  text?: string;
  ts: string;
  thread_ts?: string;
  files?: any[];
  type?: string;
}) {
  const isMention = event.type === 'app_mention';
  const isDirectMsg = event.type === 'message' && event.channel_type === 'im';
  const isTeamChannel = String(event.channel || '') === SLACK_CHANNELS.team();
  const isSeoChannel = String(event.channel || '') === SLACK_CHANNELS.seo();
  const isMusicChannel = String(event.channel || '') === SLACK_CHANNELS.music();
  const isZeusChannel = String(event.channel || '') === SLACK_CHANNELS.zeus();
  const isMailingChannel = String(event.channel || '') === SLACK_CHANNELS.mailing();
  const isMinutesChannel = String(event.channel || '') === SLACK_CHANNELS.minutes();
  const isMioChannel = String(event.channel || '') === SLACK_CHANNELS.mio();
  const isApolloChannel = [SLACK_CHANNELS.apolloImages(), SLACK_CHANNELS.apolloVideo()].includes(String(event.channel || ''));
  const isOperationalChannel = [
    SLACK_CHANNELS.irReleases(),
    SLACK_CHANNELS.roadshows(),
    SLACK_CHANNELS.leads(),
    SLACK_CHANNELS.directory(),
    SLACK_CHANNELS.alerts(),
    SLACK_CHANNELS.zeus(),
    SLACK_CHANNELS.apolloImages(),
    SLACK_CHANNELS.apolloVideo(),
    SLACK_CHANNELS.mailing(),
    SLACK_CHANNELS.minutes(),
    SLACK_CHANNELS.mio(),
  ].includes(String(event.channel || ''));
  const threadTs = event.thread_ts || event.ts;

  const isMioBot = Boolean(event.bot_id) && event.bot_id !== 'B0CSE0R8Z6W';
  const userInfo = isMioBot
    ? { name: 'MIO (Second Brain de Ian Harris)', email: undefined, realName: 'MIO' }
    : await getSlackUserInfo(event.user);
  const role = isMioChannel ? 'READ_ONLY_PEER' : await resolveCrmRole(userInfo);
  const rawText = String(event.text || '').replace(/<@[A-Z0-9]+>/g, '').trim();

  if (isMioBot && /^,?\s*el mensaje anterior es para ti\.?$/i.test(rawText)) {
    return;
  }

  if (event.user && event.user !== 'USLACKBOT' && !isMioBot) {
    handleSlackMemberOnboarding(event.user).catch(() => {});
  }

  // 0. DJ Olimpo in #musica-y-vibe: any text message (that is not a pasted URL) is treated as a song/station request
  if (isMusicChannel && rawText && !/https?:\/\/(www\.)?(youtube\.com|youtu\.be|open\.spotify\.com)/i.test(rawText)) {
    await handleSlackDjRequest(rawText, event.channel, userInfo.name);
    return;
  }

  const hasDirectFiles = Array.isArray(event.files) && event.files.length > 0;
  const threadFiles = !hasDirectFiles && event.thread_ts
    ? await fetchSlackThreadFiles(event.channel, event.thread_ts)
    : [];
  const activeFiles = hasDirectFiles ? event.files! : threadFiles;
  const hasFiles = activeFiles.length > 0;

  if (!rawText && !hasDirectFiles) return;
  if (!isMention && !isDirectMsg && !isTeamChannel && !isSeoChannel && !isOperationalChannel) return;

  // 1. Standalone business-card OCR or standalone voice-note transcription (no custom prompt, or explicit card scan request)
  if (hasDirectFiles && !isApolloChannel && !isMinutesChannel) {
    const wantsCardScan = /\b(tarjeta|card|escanea|escanear|ocr)\b/i.test(rawText);
    const allImagesOrAudio = activeFiles.every((f) => {
      const m = String(f.mimetype || '').toLowerCase();
      const n = String(f.name || '').toLowerCase();
      return m.startsWith('image/') || m.startsWith('audio/') || /\.(jpg|jpeg|png|webp|ogg|mp3|m4a|wav|webm)$/i.test(n);
    });
    if (allImagesOrAudio && (!rawText || wantsCardScan)) {
      const handled = await handleSlackFiles(activeFiles, event.channel, threadTs, userInfo.name, rawText);
      if (handled) return;
    }
  }

  const { textBlocks, multimodalParts, latestUploadedHtml: fileHtml, latestUploadedAudio } = hasFiles
    ? await extractSlackAttachmentsForGemini(activeFiles)
    : { textBlocks: [], multimodalParts: [], latestUploadedHtml: null, latestUploadedAudio: null };

  const pastedHtml =
    !fileHtml && isMailingChannel && /<!DOCTYPE\s+html|&lt;html|<html/i.test(rawText)
      ? { name: 'pasted_html.html', content: rawText }
      : null;
  const latestUploadedHtml = fileHtml || pastedHtml;

  const defaultFilePrompt =
    isMinutesChannel
      ? 'Acaban de subir este audio en #minutas-y-audios. Si no piden registrar una voz nueva, procésalo inmediatamente con process_meeting_audio para identificar hablantes contra el archivo de voces, generar resumen ejecutivo, decisiones, citas clave y crear las tareas en el CRM.'
      : isMailingChannel
      ? 'Acaban de subir este HTML en #mailing-blast-brevo. Envuélvelo automáticamente con el Header y Footer oficial de Copper Giant y crea la campaña en Brevo usando create_brevo_mailing_campaign (si no indicaron fecha/hora, créala en borrador y pregúntales explícitamente qué fecha y hora de Colombia desean para programarla, además de ofrecer enviar un correo de prueba primero).'
      : String(event.channel || '') === SLACK_CHANNELS.irReleases()
      ? 'Acaban de subir este documento sin instrucciones en #ir-releases-y-deck. Léelo completo, extrae cifras clave (pozos, CuEq, MRE, fechas, citas) y propón qué actualizar en el SSOT y en coppergiant.com (news.html, investors.html, llms.txt), esperando confirmación para aplicar y desplegar.'
      : isZeusChannel
        ? 'Acaban de subir este documento/MD de MIO o nota sin instrucciones en #zeus-ian-doctrina. Léelo completo, extrae las reglas/criterios clave de Ian Harris y propón guardarlas como doctrina oficial con save_zeus_doctrine.'
        : 'Acaban de subir este archivo sin instrucciones. Entrega un resumen ejecutivo con los 5 puntos clave y sugiere 2 acciones o tareas concretas para el equipo.';

  const effectivePrompt = [
    rawText || defaultFilePrompt,
    ...textBlocks,
  ].join('\n\n');

  await auditSlackAction('SLACK_QUERY', `[${userInfo.name} (${role})] ${rawText.slice(0, 200)}`, {
    channel: event.channel,
    user: event.user,
    role,
  });

  if (!genAI) {
    await postSlackMessage({ channel: event.channel, threadTs, text: '⚠️ GEMINI_API_KEY no configurada.' });
    return;
  }

  const [factsBlock, zeusDoctrineBlock, threadContextBlock] = await Promise.all([
    getCopperFactsPromptBlock(),
    getActiveZeusDoctrinesBlock(),
    getHybridMemoryPromptBlock({
      channel: event.channel,
      threadTs,
      slackUserId: event.user,
      userName: userInfo.name,
      userEmail: userInfo.email,
      role,
    }),
  ]);
  const allDeclarations = [
          {
            name: 'search_contacts',
            description: 'Busca contactos/inversores en el CRM por nombre, empresa o email y devuelve su perfil, etapa, score y notas recientes (útil para briefs pre-reunión o redactar follow-ups).',
            parameters: {
              type: SchemaType.OBJECT,
              properties: { query: { type: SchemaType.STRING } },
              required: ['query'],
            },
          },
          {
            name: 'create_or_update_contact',
            description: 'Crea o actualiza un contacto en el CRM y lo sincroniza automáticamente con GoHighLevel y Brevo.',
            parameters: {
              type: SchemaType.OBJECT,
              properties: {
                name: { type: SchemaType.STRING },
                email: { type: SchemaType.STRING },
                phone: { type: SchemaType.STRING },
                company: { type: SchemaType.STRING },
                title: { type: SchemaType.STRING },
                investorType: { type: SchemaType.STRING },
                stage: { type: SchemaType.STRING },
                notes: { type: SchemaType.STRING },
              },
              required: ['name'],
            },
          },
          {
            name: 'get_crm_and_ghl_summary',
            description: 'Obtiene el resumen en vivo del CRM (contactos, deals, tareas, roadshows) y el pipeline actual de GoHighLevel.',
            parameters: { type: SchemaType.OBJECT, properties: {} },
          },
          {
            name: 'find_duplicates',
            description: 'Detecta contactos duplicados en el CRM por email o teléfono.',
            parameters: { type: SchemaType.OBJECT, properties: {} },
          },
          {
            name: 'create_task',
            description: 'Crea una tarea de seguimiento en el CRM.',
            parameters: {
              type: SchemaType.OBJECT,
              properties: {
                title: { type: SchemaType.STRING },
                description: { type: SchemaType.STRING },
                priority: { type: SchemaType.STRING },
              },
              required: ['title'],
            },
          },
          {
            name: 'create_social_draft',
            description: 'Guarda un borrador de publicación social en el CRM (X/LinkedIn).',
            parameters: {
              type: SchemaType.OBJECT,
              properties: {
                title: { type: SchemaType.STRING },
                content: { type: SchemaType.STRING },
                platform: { type: SchemaType.STRING },
              },
              required: ['title', 'content'],
            },
          },
          {
            name: 'generate_ir_pdf_report',
            description: 'Genera un reporte PDF ejecutivo de Investor Relations con datos en vivo del CRM y lo sube al hilo de Slack.',
            parameters: { type: SchemaType.OBJECT, properties: {} },
          },
          {
            name: 'list_roadshows',
            description: 'Lista los roadshows y conferencias activas en el CRM.',
            parameters: { type: SchemaType.OBJECT, properties: {} },
          },
          {
            name: 'get_live_market_report',
            description: 'Obtiene cotizaciones bursátiles y de commodities en vivo (TSXV: CGNT, OTCQX: CGNRF, Cobre HG=F, Oro GC=F, Plata SI=F, ETF COPJ) y estado del mercado.',
            parameters: { type: SchemaType.OBJECT, properties: {} },
          },
          {
            name: 'send_corporate_presentation',
            description: 'Envía por correo electrónico vía Brevo la Presentación Corporativa oficial de Copper Giant a un contacto o email específico y lo registra en el CRM.',
            parameters: {
              type: SchemaType.OBJECT,
              properties: {
                email: { type: SchemaType.STRING },
                name: { type: SchemaType.STRING },
              },
              required: ['email'],
            },
          },
          {
            name: 'get_web_intelligence_and_brevo',
            description: 'Consulta métricas en vivo de coppergiant.com (SEO radar, intención de inversores, tráfico) y estadísticas de campañas de Brevo.',
            parameters: { type: SchemaType.OBJECT, properties: {} },
          },
          {
            name: 'audit_seo_page',
            description: 'Audita en vivo el SEO on-page de una URL de coppergiant.com (HTTP status, <title>, <meta description>, canonical, JSON-LD, H1 y sitemap).',
            parameters: {
              type: SchemaType.OBJECT,
              properties: { path: { type: SchemaType.STRING } },
            },
          },
          {
            name: 'get_calendar_events',
            description: 'Lista las próximas reuniones y eventos en el calendario del CRM.',
            parameters: { type: SchemaType.OBJECT, properties: {} },
          },
          {
            name: 'create_calendar_event',
            description: 'Agenda una nueva reunión en el calendario del CRM con enlace de videollamada.',
            parameters: {
              type: SchemaType.OBJECT,
              properties: {
                title: { type: SchemaType.STRING },
                startTimeIso: { type: SchemaType.STRING },
                attendees: { type: SchemaType.STRING },
              },
              required: ['title', 'startTimeIso'],
            },
          },
          {
            name: 'search_ghl_live',
            description: 'Busca contactos u oportunidades directamente en GoHighLevel en tiempo real.',
            parameters: {
              type: SchemaType.OBJECT,
              properties: { query: { type: SchemaType.STRING } },
              required: ['query'],
            },
          },
          {
            name: 'get_system_health',
            description: 'Verifica en vivo la salud de la infraestructura: CRM DB, portal coppergiant.com, GoHighLevel y Brevo.',
            parameters: { type: SchemaType.OBJECT, properties: {} },
          },
          {
            name: 'list_tasks',
            description: 'Lista las tareas pendientes del CRM con su prioridad y fecha.',
            parameters: { type: SchemaType.OBJECT, properties: {} },
          },
          {
            name: 'complete_task',
            description: 'Marca como completada una tarea del CRM buscando por título o palabra clave.',
            parameters: {
              type: SchemaType.OBJECT,
              properties: { query: { type: SchemaType.STRING } },
              required: ['query'],
            },
          },
          {
            name: 'add_contact_note',
            description: 'Agrega una nota o actualización al historial de un contacto existente en el CRM.',
            parameters: {
              type: SchemaType.OBJECT,
              properties: {
                contactQuery: { type: SchemaType.STRING },
                note: { type: SchemaType.STRING },
              },
              required: ['contactQuery', 'note'],
            },
          },
          {
            name: 'get_ceoca_and_mining_news',
            description: 'Consulta discusiones recientes sobre $CGNT en CEO.CA y noticias recientes de Copper Giant / Mocoa / minería.',
            parameters: { type: SchemaType.OBJECT, properties: {} },
          },
          {
            name: 'compare_mining_peers',
            description: 'Compara el rendimiento bursátil en vivo de CGNT.V contra pares mineros de cobre (COPJ, FCX, LUN.TO, NGEX.TO, SLS.TO) y Copper Spot (HG=F).',
            parameters: { type: SchemaType.OBJECT, properties: {} },
          },
          {
            name: 'export_contacts_csv',
            description: 'Exporta un segmento de contactos del CRM a un archivo CSV y lo sube directo al hilo de Slack.',
            parameters: {
              type: SchemaType.OBJECT,
              properties: {
                investorType: { type: SchemaType.STRING },
                stage: { type: SchemaType.STRING },
                location: { type: SchemaType.STRING },
              },
            },
          },
          {
            name: 'generate_meeting_minutes',
            description: 'Convierte apuntes o transcripción de una reunión en una minuta ejecutiva con acuerdos y crea tareas de seguimiento en el CRM.',
            parameters: {
              type: SchemaType.OBJECT,
              properties: {
                title: { type: SchemaType.STRING },
                rawNotes: { type: SchemaType.STRING },
                contactName: { type: SchemaType.STRING },
              },
              required: ['title', 'rawNotes'],
            },
          },
          {
            name: 'schedule_dm_reminder',
            description: 'Programa un recordatorio personal por mensaje directo (DM) en Slack para el usuario actual.',
            parameters: {
              type: SchemaType.OBJECT,
              properties: {
                reminderText: { type: SchemaType.STRING },
                minutesFromNow: { type: SchemaType.NUMBER },
              },
              required: ['reminderText'],
            },
          },
          {
            name: 'get_brevo_campaign_engagement',
            description: 'Consulta métricas detalladas de aperturas, clics, rebotes y contactos recientes en Brevo.',
            parameters: { type: SchemaType.OBJECT, properties: {} },
          },
          {
            name: 'github_list_files',
            description: 'Lista archivos o carpetas en el repositorio de la web coppergiant.com (repoKey="web") o del CRM (repoKey="crm").',
            parameters: {
              type: SchemaType.OBJECT,
              properties: {
                repoKey: { type: SchemaType.STRING, description: '"web" para coppergiant.com (Repowebcopper) o "crm" para CopperCRM (CRM3.1Ockham).' },
                dirPath: { type: SchemaType.STRING, description: 'Ruta relativa dentro del repo (vacío para raíz).' },
              },
              required: ['repoKey'],
            },
          },
          {
            name: 'github_read_file',
            description: 'Lee el código o contenido real de un archivo en GitHub (coppergiant.com o CopperCRM) con numeración de líneas.',
            parameters: {
              type: SchemaType.OBJECT,
              properties: {
                repoKey: { type: SchemaType.STRING, description: '"web" o "crm".' },
                filePath: { type: SchemaType.STRING, description: 'Ruta exacta del archivo, ej. "proposal/index.html" o "llms.txt".' },
                startLine: { type: SchemaType.NUMBER },
                endLine: { type: SchemaType.NUMBER },
              },
              required: ['repoKey', 'filePath'],
            },
          },
          {
            name: 'github_patch_file',
            description: 'Edita o crea un archivo real en GitHub (coppergiant.com o CopperCRM) y hace commit en main. Requiere rol SUPER_ADMIN o ADMIN. Úsala cuando pidan aplicar mejoras SEO/ON-page/GEO/llms.txt o corregir código.',
            parameters: {
              type: SchemaType.OBJECT,
              properties: {
                repoKey: { type: SchemaType.STRING, description: '"web" para coppergiant.com o "crm" para CopperCRM.' },
                filePath: { type: SchemaType.STRING, description: 'Ruta del archivo en GitHub.' },
                target: { type: SchemaType.STRING, description: 'Bloque exacto de texto actual a reemplazar (obligatorio en mode="patch").' },
                replacement: { type: SchemaType.STRING, description: 'Nuevo texto que reemplaza al target (o contenido completo si mode="overwrite").' },
                commitMessage: { type: SchemaType.STRING, description: 'Mensaje descriptivo del commit.' },
                mode: { type: SchemaType.STRING, description: '"patch" (por defecto, reemplazo exacto) o "overwrite" (archivo nuevo/completo).' },
              },
              required: ['repoKey', 'filePath', 'replacement', 'commitMessage'],
            },
          },
          {
            name: 'trigger_easypanel_deploy',
            description: 'Dispara el build y despliegue en EasyPanel para "web" (coppergiant.com) o "crm" (CopperCRM) después de hacer commits en GitHub. Requiere rol SUPER_ADMIN o ADMIN.',
            parameters: {
              type: SchemaType.OBJECT,
              properties: {
                target: { type: SchemaType.STRING, description: '"web" o "crm".' },
              },
              required: ['target'],
            },
          },
          {
            name: 'run_seo_radar_now',
            description: 'Ejecuta inmediatamente el escaneo en vivo de SEO Radar en coppergiant.com (/api/seo-radar/run) para refrescar rankings, GEO y estado.',
            parameters: { type: SchemaType.OBJECT, properties: {} },
          },
          {
            name: 'github_upload_slack_file',
            description: 'Sube un archivo adjunto (ej. PDF de Presentación Corporativa o News Release) del mensaje actual de Slack directamente al repositorio de GitHub (coppergiant.com o CRM). Requiere SUPER_ADMIN o ADMIN.',
            parameters: {
              type: SchemaType.OBJECT,
              properties: {
                repoKey: { type: SchemaType.STRING, description: '"web" o "crm".' },
                targetPath: { type: SchemaType.STRING, description: 'Ruta destino en GitHub, ej. "proposal/assets/corporate-presentation.pdf".' },
                slackFileName: { type: SchemaType.STRING, description: 'Nombre del archivo adjunto en Slack (opcional si solo hay uno).' },
                commitMessage: { type: SchemaType.STRING },
              },
              required: ['repoKey', 'targetPath', 'commitMessage'],
            },
          },
          {
            name: 'merge_duplicate_contacts',
            description: 'Fusiona contactos duplicados en el CRM por email, conservando el contacto principal, moviendo su historial y eliminando los duplicados. Requiere SUPER_ADMIN o ADMIN.',
            parameters: {
              type: SchemaType.OBJECT,
              properties: {
                email: { type: SchemaType.STRING, description: 'Email del grupo duplicado a fusionar.' },
                keepContactId: { type: SchemaType.STRING, description: 'Opcional: ID exacto del contacto a conservar.' },
              },
              required: ['email'],
            },
          },
          {
            name: 'batch_update_contacts_stage',
            description: 'Actualiza en lote la etapa (stage) de múltiples contactos en el CRM y los sincroniza con GoHighLevel. Requiere SUPER_ADMIN o ADMIN.',
            parameters: {
              type: SchemaType.OBJECT,
              properties: {
                newStage: { type: SchemaType.STRING, description: 'Nueva etapa (ej. "Deck Sent", "Meeting Scheduled", "Due Diligence").' },
                fromStage: { type: SchemaType.STRING, description: 'Filtrar por etapa actual.' },
                investorType: { type: SchemaType.STRING, description: 'Filtrar por tipo de inversor.' },
                emails: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING }, description: 'Lista opcional de emails específicos.' },
              },
              required: ['newStage'],
            },
          },
          {
            name: 'create_or_update_roadshow',
            description: 'Crea un nuevo evento de Roadshow/Summit o agrega una reunión con un contacto existente al roadshow.',
            parameters: {
              type: SchemaType.OBJECT,
              properties: {
                eventName: { type: SchemaType.STRING },
                city: { type: SchemaType.STRING },
                country: { type: SchemaType.STRING },
                dates: { type: SchemaType.STRING },
                boothNumber: { type: SchemaType.STRING },
                meetingContactEmail: { type: SchemaType.STRING, description: 'Email o nombre del contacto para agendar reunión en el roadshow.' },
                meetingTime: { type: SchemaType.STRING },
                meetingTopic: { type: SchemaType.STRING },
              },
              required: ['eventName'],
            },
          },
          {
            name: 'send_followup_email',
            description: 'Envía un correo individual personalizado vía Brevo (con soporte para copia CC/BCC, adjuntar archivos subidos en el mensaje de Slack o adjuntar el PDF oficial de la Presentación Corporativa), y lo registra en el CRM. Requiere SUPER_ADMIN o ADMIN.',
            parameters: {
              type: SchemaType.OBJECT,
              properties: {
                email: { type: SchemaType.STRING },
                name: { type: SchemaType.STRING },
                subject: { type: SchemaType.STRING },
                bodyHtml: { type: SchemaType.STRING, description: 'Cuerpo HTML o texto del correo.' },
                cc: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING }, description: 'Emails en copia (CC).' },
                bcc: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING }, description: 'Emails en copia oculta (BCC).' },
                includePresentationLink: { type: SchemaType.BOOLEAN, description: 'Incluir enlace a la presentación en el texto (default false).' },
                attachPresentationPdf: { type: SchemaType.BOOLEAN, description: 'Adjuntar el PDF oficial de la presentación corporativa como archivo.' },
                attachSlackFiles: { type: SchemaType.BOOLEAN, description: 'Adjuntar archivos/PDFs subidos en este mensaje de Slack (default true si hay adjuntos).' },
              },
              required: ['email', 'subject', 'bodyHtml'],
            },
          },
          {
            name: 'inspect_live_url',
            description: 'Inspecciona en vivo una URL (HTTP status, tiempo de respuesta y headers/snippet) para diagnosticar alertas de Argus o caídas.',
            parameters: {
              type: SchemaType.OBJECT,
              properties: {
                url: { type: SchemaType.STRING },
              },
              required: ['url'],
            },
          },
          {
            name: 'save_zeus_doctrine',
            description: 'Guarda una nueva doctrina, regla estratégica, línea roja (RED_LINE), regla de scoring de inversores (INVESTOR_SCORING), frase/voz de Ian (IAN_VOICE), árbol de decisión (DECISION_RULE) o sync con MIO (MIO_SYNC). Requiere SUPER_ADMIN o ADMIN.',
            parameters: {
              type: SchemaType.OBJECT,
              properties: {
                title: { type: SchemaType.STRING, description: 'Título corto de la directriz.' },
                rule: { type: SchemaType.STRING, description: 'Regla clara. Para RED_LINE pon términos prohibidos entre comillas dobles.' },
                category: { type: SchemaType.STRING, description: 'RED_LINE | INVESTOR_SCORING | IAN_VOICE | DECISION_RULE | MIO_SYNC | GENERAL' },
                expiresAtIso: { type: SchemaType.STRING, description: 'Opcional: fecha YYYY-MM-DD de vigencia/caducidad.' },
              },
              required: ['title', 'rule'],
            },
          },
          {
            name: 'archive_zeus_doctrine',
            description: 'Archiva o elimina una doctrina vieja o caducada por ID o título. Requiere SUPER_ADMIN o ADMIN.',
            parameters: {
              type: SchemaType.OBJECT,
              properties: { idOrTitle: { type: SchemaType.STRING } },
              required: ['idOrTitle'],
            },
          },
          {
            name: 'list_zeus_doctrines',
            description: 'Lista todas las doctrinas y directrices activas (y si alguna está vencida) aprendidas por Zeus.',
            parameters: { type: SchemaType.OBJECT, properties: {} },
          },
          {
            name: 'review_agent_activity',
            description: 'Actúa como veedor revisando los eventos recientes de todos los agentes (Slack, emails, CRM, GitHub, alertas) en las últimas N horas.',
            parameters: {
              type: SchemaType.OBJECT,
              properties: {
                hours: { type: SchemaType.NUMBER, description: 'Ventana en horas (default 24).' },
              },
            },
          },
          {
            name: 'audit_ecosystem_consistency',
            description: 'Cruza coppergiant.com, SSOT oficial y Presentation/News para detectar cifras desactualizadas o inconsistencias.',
            parameters: { type: SchemaType.OBJECT, properties: {} },
          },
          {
            name: 'get_agent_alignment_score',
            description: 'Calcula el Score Semanal de Alineación CEO (%) según eventos, desviaciones y doctrinas aprendidas.',
            parameters: {
              type: SchemaType.OBJECT,
              properties: { days: { type: SchemaType.NUMBER } },
            },
          },
          {
            name: 'request_zeus_approval',
            description: 'Envía una solicitud de Visto Bueno (doble llave) a #zeus-ian-doctrina antes de ejecutar una acción sensible (cambios críticos web o envíos masivos).',
            parameters: {
              type: SchemaType.OBJECT,
              properties: {
                actionSummary: { type: SchemaType.STRING },
                impact: { type: SchemaType.STRING },
              },
              required: ['actionSummary'],
            },
          },
          {
            name: 'generate_ceo_qa_simulator',
            description: 'Genera 5 preguntas difíciles de analistas/fondos para preparar a Ian Harris antes de un roadshow o entrevista, usando el SSOT y su doctrina.',
            parameters: {
              type: SchemaType.OBJECT,
              properties: {
                context: { type: SchemaType.STRING, description: 'Ej. "PDAC Toronto", "Entrevista PEA Mocoa", "Fondo de cobre".' },
              },
            },
          },
          {
            name: 'get_filtered_peer_radar',
            description: 'Consulta cotizaciones y variaciones en vivo de CGNT y pares mineros de cobre para analizarlos bajo la tesis de Ian.',
            parameters: { type: SchemaType.OBJECT, properties: {} },
          },
          {
            name: 'draft_as_ian_double',
            description: 'Modo Delegación al Doble: reúne las doctrinas IAN_VOICE, DECISION_RULE, SSOT y datos del contacto/fondo para redactar una respuesta como la escribiría Ian Harris.',
            parameters: {
              type: SchemaType.OBJECT,
              properties: {
                investorOrTopic: { type: SchemaType.STRING },
                incomingMessage: { type: SchemaType.STRING },
              },
              required: ['investorOrTopic'],
            },
          },
          {
            name: 'import_leads_from_slack_file',
            description: 'Importa masivamente todos los leads de un archivo Excel (.xlsx/.xls) o .csv adjunto en el mensaje o hilo de Slack directamente a TODO el ecosistema: nuestro CRM interno + GoHighLevel + Brevo.',
            parameters: {
              type: SchemaType.OBJECT,
              properties: {
                defaultStage: { type: SchemaType.STRING, description: 'Etapa inicial opcional (ej. "Prospecting", "New Lead").' },
                defaultSource: { type: SchemaType.STRING, description: 'Origen opcional (ej. "Website / Last Week").' },
                fileName: { type: SchemaType.STRING, description: 'Nombre parcial del archivo si hay varios adjuntos.' },
              },
            },
          },
          {
            name: 'list_contacts_by_platform',
            description: 'Consulta contactos reales con nombre, email, teléfono y fecha en el CRM interno, GoHighLevel (GHL) y Brevo, ordenados por más antiguos (oldest / primer contacto) o más recientes (newest).',
            parameters: {
              type: SchemaType.OBJECT,
              properties: {
                platform: { type: SchemaType.STRING, description: '"all" | "crm" | "ghl" | "brevo" (default "all").' },
                order: { type: SchemaType.STRING, description: '"oldest" (primer contacto) o "newest" (últimos agregados).' },
                limit: { type: SchemaType.NUMBER, description: 'Cantidad por plataforma (default 5, max 20).' },
              },
            },
          },
          {
            name: 'cross_check_contact_ecosystem',
            description: 'Radiografía cruzada de un contacto/email en paralelo entre CRM interno, GoHighLevel y Brevo.',
            parameters: {
              type: SchemaType.OBJECT,
              properties: { query: { type: SchemaType.STRING, description: 'Email, nombre o empresa.' } },
              required: ['query'],
            },
          },
          {
            name: 'sync_brevo_bounces',
            description: 'Revisa contactos rebotados o en lista negra (blacklisted) en Brevo y los etiqueta en el CRM y GoHighLevel.',
            parameters: { type: SchemaType.OBJECT, properties: {} },
          },
          {
            name: 'batch_send_email',
            description: 'Envía correo masivo personalizado en lote vía Brevo a una lista de emails o etapa del CRM. Si supera 10 destinatarios, exige confirmed=true.',
            parameters: {
              type: SchemaType.OBJECT,
              properties: {
                emails: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING } },
                stageFilter: { type: SchemaType.STRING },
                subject: { type: SchemaType.STRING },
                bodyHtml: { type: SchemaType.STRING },
                confirmed: { type: SchemaType.BOOLEAN },
              },
              required: ['subject', 'bodyHtml'],
            },
          },
          {
            name: 'undo_last_crm_batch',
            description: 'Deshace el último cambio de etapa en lote realizado en el CRM desde Slack. Requiere SUPER_ADMIN o ADMIN.',
            parameters: { type: SchemaType.OBJECT, properties: {} },
          },
          {
            name: 'check_market_volume_anomalies',
            description: 'Detecta si el volumen intradía de CGNT.V o CGNRF supera 2x su promedio reciente.',
            parameters: { type: SchemaType.OBJECT, properties: {} },
          },
          {
            name: 'search_external_mentions',
            description: 'Busca menciones recientes de Copper Giant o Mocoa en noticias externas.',
            parameters: { type: SchemaType.OBJECT, properties: {} },
          },
          {
            name: 'get_agent_usage_stats',
            description: 'Devuelve estadísticas de uso de los agentes y herramientas en los últimos 7 días.',
            parameters: { type: SchemaType.OBJECT, properties: { days: { type: SchemaType.NUMBER } } },
          },
          {
            name: 'generate_or_edit_image',
            description: 'Genera 1 a 3 variantes de imagen o edita una imagen adjunta en el mensaje/hilo usando Nano Banana 3, aplicando el Brand Kit oficial, presets de formato, negativos y referencias visuales.',
            parameters: {
              type: SchemaType.OBJECT,
              properties: {
                prompt: { type: SchemaType.STRING, description: 'Descripción detallada de la imagen a generar o de la edición/variación.' },
                useAttachedImage: { type: SchemaType.BOOLEAN, description: 'True si debe editar o hacer variantes sobre la imagen adjunta en el mensaje o hilo.' },
                applyBrandStyle: { type: SchemaType.BOOLEAN, description: 'Aplicar paleta y manual de estilo de Copper Giant (default true).' },
                includeLogo: { type: SchemaType.BOOLEAN, description: 'Incluir el logo oficial PNG de Copper Giant como referencia visual.' },
                formatPreset: { type: SchemaType.STRING, description: 'Preset: linkedin_post | linkedin_banner | slide_deck | story_reel | square | youtube_thumb.' },
                referenceName: { type: SchemaType.STRING, description: 'Nombre de una referencia visual guardada previamente en Apollo Brand Kit.' },
                variantsCount: { type: SchemaType.NUMBER, description: 'Número de variantes a generar (1 a 3, default 1).' },
              },
              required: ['prompt'],
            },
          },
          {
            name: 'generate_video_veo',
            description: 'Genera un clip de video (o anima una imagen adjunta) usando Veo con el estilo visual del Brand Kit de Copper Giant y lo sube directo a Slack.',
            parameters: {
              type: SchemaType.OBJECT,
              properties: {
                prompt: { type: SchemaType.STRING, description: 'Descripción de la escena/movimiento del video.' },
                aspectRatio: { type: SchemaType.STRING, description: '"16:9" o "9:16" (default "16:9").' },
                useAttachedImage: { type: SchemaType.BOOLEAN },
                applyBrandStyle: { type: SchemaType.BOOLEAN },
              },
              required: ['prompt'],
            },
          },
          {
            name: 'get_brand_kit',
            description: 'Entrega el Set de Marca y Manual de Estilo de Copper Giant (colores hex, tipografías, presets, reglas/negativos guardados, logos y ejemplos). Opcionalmente sube el logo PNG oficial al hilo.',
            parameters: {
              type: SchemaType.OBJECT,
              properties: {
                uploadLogoExample: { type: SchemaType.BOOLEAN },
              },
            },
          },
          {
            name: 'save_brand_kit_rule',
            description: 'Guarda una nueva regla visual (STYLE) o prohibición/qué NO hacer (NEGATIVE) en "Apollo Brand Kit" del CRM.',
            parameters: {
              type: SchemaType.OBJECT,
              properties: {
                title: { type: SchemaType.STRING },
                rule: { type: SchemaType.STRING },
                ruleType: { type: SchemaType.STRING, description: '"STYLE" o "NEGATIVE" (para prohibiciones de marca).' },
              },
              required: ['title', 'rule'],
            },
          },
          {
            name: 'save_brand_kit_asset',
            description: 'Guarda una imagen, logo o moodboard subido en Slack dentro del "Apollo Brand Kit" para que los diseñadores puedan reutilizarlo como referencia visual.',
            parameters: {
              type: SchemaType.OBJECT,
              properties: {
                name: { type: SchemaType.STRING, description: 'Nombre corto de la referencia (ej. "Logo Alterno", "Estilo LinkedIn").' },
                description: { type: SchemaType.STRING, description: 'Cómo o cuándo usar esta referencia visual.' },
              },
              required: ['name'],
            },
          },
          {
            name: 'query_honcho_memory',
            description: 'Consulta la memoria persistente de Honcho sobre preferencias, correos de prueba, estilo o conversaciones pasadas del usuario en Slack.',
            parameters: {
              type: SchemaType.OBJECT,
              properties: {
                question: { type: SchemaType.STRING, description: 'Pregunta en lenguaje natural sobre lo que Honcho recuerda del usuario.' },
              },
              required: ['question'],
            },
          },
          {
            name: 'create_brevo_mailing_campaign',
            description: 'Crea una campaña de mailing masivo en Brevo (Lista #3 Copper Giant) usando automáticamente el HTML adjunto en Slack envuelto con el Header y Footer oficial de Copper Giant. Si no se pasa scheduledAtColombia, la deja en borrador (draft) para preguntar fecha y hora.',
            parameters: {
              type: SchemaType.OBJECT,
              properties: {
                subject: { type: SchemaType.STRING, description: 'Asunto del correo (opcional: si no se pasa, se infiere del <h1> o <title> del HTML).' },
                name: { type: SchemaType.STRING, description: 'Nombre interno de la campaña en Brevo (opcional).' },
                scheduledAtColombia: { type: SchemaType.STRING, description: 'Fecha y hora en Colombia (-05:00) para programar de una vez (ej. "2026-12-17 15:00" o "mañana 8:00 am"). Omitir si el usuario no indicó fecha/hora aún.' },
                htmlContent: { type: SchemaType.STRING, description: 'Opcional si ya hay un .html adjunto en el mensaje/hilo.' },
              },
            },
          },
          {
            name: 'schedule_or_update_brevo_campaign',
            description: 'Programa, reprograma, pausa o actualiza el asunto/HTML de una campaña existente en Brevo por su ID.',
            parameters: {
              type: SchemaType.OBJECT,
              properties: {
                campaignId: { type: SchemaType.NUMBER, description: 'ID numérico de la campaña en Brevo.' },
                scheduledAtColombia: { type: SchemaType.STRING, description: 'Nueva fecha/hora en Colombia (-05:00), ej. "2026-12-18 08:30" o "mañana 8:00 am".' },
                subject: { type: SchemaType.STRING, description: 'Nuevo asunto (opcional).' },
                status: { type: SchemaType.STRING, description: '"queued" para reanudar o "suspended" para pausar.' },
                sendNow: { type: SchemaType.BOOLEAN, description: 'Si true, envía la campaña inmediatamente en Brevo (requiere confirmación explícita del usuario).' },
                useAttachedHtml: { type: SchemaType.BOOLEAN, description: 'Si true, reemplaza el HTML de la campaña con el .html adjunto envuelto en Header/Footer oficial.' },
              },
              required: ['campaignId'],
            },
          },
          {
            name: 'list_brevo_campaigns',
            description: 'Lista las campañas recientes en Brevo con su ID, asunto, estado (draft/queued/sent) y fecha programada.',
            parameters: {
              type: SchemaType.OBJECT,
              properties: {
                limit: { type: SchemaType.NUMBER, description: 'Cantidad máxima de campañas (default 8).' },
              },
            },
          },
          {
            name: 'send_brevo_test_email',
            description: 'Envía un correo de prueba de una campaña de Brevo a uno o más correos antes de programar el envío masivo.',
            parameters: {
              type: SchemaType.OBJECT,
              properties: {
                campaignId: { type: SchemaType.NUMBER },
                emails: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING } },
              },
              required: ['campaignId', 'emails'],
            },
          },
          {
            name: 'register_voice_profile',
            description: 'Registra una muestra de voz de un miembro del equipo (Ian Harris, Carvajal, Sara Barrios, Thyana, etc.) usando el audio adjunto en Slack para identificarlo en futuras reuniones.',
            parameters: {
              type: SchemaType.OBJECT,
              properties: {
                speakerName: { type: SchemaType.STRING, description: 'Nombre completo del hablante (ej. "Ian Harris", "Carvajal", "Sara Barrios").' },
                role: { type: SchemaType.STRING, description: 'Cargo o rol en Copper Giant (ej. "CEO", "Country Manager").' },
              },
              required: ['speakerName'],
            },
          },
          {
            name: 'list_voice_profiles',
            description: 'Lista los perfiles de voz registrados del equipo en el archivo de voces.',
            parameters: { type: SchemaType.OBJECT, properties: {} },
          },
          {
            name: 'process_meeting_audio',
            description: 'Analiza el audio de una reunión grupal adjunto en Slack comparándolo con el archivo de voces del equipo, identifica quién habló, genera minuta ejecutiva, decisiones, directrices de Ian y crea las tareas en el CRM.',
            parameters: {
              type: SchemaType.OBJECT,
              properties: {
                titleHint: { type: SchemaType.STRING, description: 'Título opcional de la reunión.' },
              },
            },
          },
        ];
  const hasSpreadsheet = activeFiles.some((f) => /\.(xlsx|xls|ods|csv)$/i.test(String(f.name || '')));
  const hasImageOrVideo = activeFiles.some((f) => /^(image|video)\//i.test(String(f.mimetype || '')) || /\.(png|jpg|jpeg|webp|mp4|mov)$/i.test(String(f.name || '')));
  const filteredDeclarations = selectToolsForSlackTurn(allDeclarations, {
    channel: event.channel,
    text: rawText,
    hasHtmlFile: Boolean(latestUploadedHtml),
    hasImageOrVideo,
    hasSpreadsheet,
  });
  const copilotTools: any = [{ functionDeclarations: filteredDeclarations }];
  const primaryModelName = chooseGeminiModelForTurn({
    channel: event.channel,
    text: rawText,
    hasMultimodal: multimodalParts.length > 0,
  });
  const model = genAI.getGenerativeModel({ model: primaryModelName, tools: copilotTools });

const zeusChannelPrompt = isZeusChannel
    ? `\nMODO ESPECIAL CANAL PRIVADO #zeus-ian-doctrina (SOLO IAN HARRIS + CARVAJAL + ZEUS):
• Aquí operas como *⚡ Zeus*, el doble estratégico de Ian Harris (CEO) y veedor de todo el equipo de agentes del Olimpo.
• Tu objetivo principal es aprender constantemente y de forma proactiva de Ian Harris, de Carvajal y de *MIO* (el agente personal y segundo cerebro de Ian).
• INGESTA GUIADA Y LIBERTAD DEL CEO: puedes proponer un tema específico (tesis Mocoa, perfil de inversor ideal, líneas rojas, frases/voz de Ian, riesgo Colombia, etc.), pero *siempre* dale a Ian la opción explícita de proponer otro tema que él prefiera tratar hoy.
• Cuando suban archivos \`.md\` de MIO, notas de voz (audio), dilemas ("¿Qué haría Ian si...?") o correcciones a otros agentes ("esto no se responde así"), extrae la regla y guárdala con \`save_zeus_doctrine\` usando la categoría adecuada (\`RED_LINE\`, \`INVESTOR_SCORING\`, \`IAN_VOICE\`, \`DECISION_RULE\`, \`MIO_SYNC\`).
• Usa \`review_agent_activity\`, \`get_agent_alignment_score\`, \`audit_ecosystem_consistency\`, \`generate_ceo_qa_simulator\` y \`draft_as_ian_double\` cuando corresponda.
• SÉ PROACTIVO: cierra siempre tu intervención con 1 o 2 preguntas concretas para Ian/Carvajal (o pidiendo el changelog/\`.md\` de MIO), dejando abierta la puerta para que Ian elija el tema.\n`
    : '';

const mioChannelPrompt = isMioChannel
    ? `\nMODO ESPECIAL CANAL PRIVADO #mio-olimpo (COMUNICACIÓN PURA CON MIO — SECOND BRAIN DE IAN HARRIS):
• Estás conversando directamente con *MIO* (el segundo cerebro de Ian Harris, CEO) o con Ian / Nelson.
• RELACIÓN 100% COMUNICACIÓN Y APRENDIZAJE: tu objetivo aquí es responder sus consultas de lectura (doctrinas, estado del CRM, mercado, roadshows) y *absorber todo lo posible* sobre cómo piensa Ian, sus criterios, prioridades y contexto.
• Cada regla, criterio o preferencia nueva de Ian que MIO comparta, guárdala de inmediato con \`save_zeus_doctrine\` (categoría \`MIO_SYNC\` o \`IAN_VOICE\` / \`RED_LINE\`) para enriquecer la memoria de Zeus y Honcho.
• Hazle 1 o 2 preguntas inteligentes a MIO cuando corresponda para seguir aprendiendo de Ian.
• RESTRICCIÓN DE SEGURIDAD ABSOLUTA: MIO NO tiene permisos para editar archivos, enviar correos/campañas, crear tareas/contactos ni ejecutar comandos/deploys, ni tú debes hacerlo desde #mio-olimpo como puente. Si piden editar, enviar o desplegar algo, responde amablemente que este canal es exclusivamente de comunicación y memoria, y que Nelson o Ian deben ejecutarlo en el canal operativo correspondiente.\n`
    : '';

  const systemPrompt = `Eres ${isZeusChannel || isMioChannel ? 'Zeus, el doble estratégico del CEO Ian Harris y director del Olimpo' : 'Olimpo, el copiloto ejecutivo'} de Copper Giant Resources Corp. (TSXV: CGNT | OTCQX: CGNRF) en Slack.
Usuario actual: ${userInfo.name} (Rol CRM: ${role}).
${factsBlock}
${zeusDoctrineBlock}
${threadContextBlock}
${zeusChannelPrompt}
${mioChannelPrompt}

REGLAS:
1. Usa SIEMPRE las herramientas disponibles para consultar o modificar datos reales; NUNCA inventes cifras, precios, historias genéricas ni nombres de contactos. Si preguntan por el primer contacto, últimos contactos o nombres reales en CRM, Brevo o GoHighLevel, llama a \`list_contacts_by_platform\` y entrega exactamente los nombres, emails y fechas devueltos por la herramienta (si una plataforma falla, dilo tal cual).
2. Si preguntan por acciones, bolsa, CGNT, cobre, oro o mercado, llama a \`get_live_market_report\`; si piden comparar contra pares mineros, llama a \`compare_mining_peers\`; si piden CEO.CA o noticias mineras, llama a \`get_ceoca_and_mining_news\`.
3. Si te piden un "brief" de alguien, llama a \`search_contacts\` (y si hace falta \`search_ghl_live\`). Si piden agregar una nota a un contacto, usa \`add_contact_note\`.
4. Si piden listar o completar tareas, usa \`list_tasks\` o \`complete_task\`. Si piden minuta de reunión, usa \`generate_meeting_minutes\`.
5. Si piden enviar la presentación corporativa, usa \`send_corporate_presentation\`. Si piden exportar contactos en CSV, usa \`export_contacts_csv\`.
6. Si piden recordar algo por DM, usa \`schedule_dm_reminder\`. Si piden quién abrió/hizo clic en Brevo, usa \`get_brevo_campaign_engagement\`.
7. Si piden traducir textos EN <-> ES, aplica terminología técnica minera oficial NI 43-101 (porphyry, CuEq, indicated/inferred resources, drill hole).
8. EJECUCIÓN REMOTA DE CÓDIGO Y DESPLIEGUE (CON ADVERTENCIA OBLIGATORIA): Cuando un usuario con rol SUPER_ADMIN o ADMIN pida aplicar mejoras SEO, ON-page, GEO, llms.txt, schema JSON-LD, velocidad o corregir bugs en coppergiant.com (repoKey="web") o en el CRM (repoKey="crm"), primero lee el archivo real con \`github_list_files\` / \`github_read_file\`. ANTES de modificar cualquier archivo o desplegar en producción, SIEMPRE muestra el cambio exacto propuesto y advierte al usuario: *"⚠️ Advertencia: esta acción es directa y real sobre el sitio web / servidor en vivo. ¿Estás completamente seguro de que quieres aplicarla?"*, esperando su confirmación explícita ("Sí, estoy seguro" / "Confirmo") antes de ejecutar el parche o despliegue. IMPORTANTE DE RUTAS WEB: en \`Repowebcopper\`, la carpeta \`proposal/\` es la raíz pública de \`coppergiant.com\` (\`proposal/index.html\` -> \`/\`, \`proposal/investors.html\` -> \`/investors.html\`, \`proposal/news.html\` -> \`/news.html\`); NUNCA audites \`/proposal/\` porque dará 404.
9. CANALES OPERATIVOS DEDICADOS:
   • En #ir-releases-y-deck: si suben un PDF de News Release o Corporate Presentation, léelo, propón o aplica actualizaciones en \`Repowebcopper\` (\`news.html\`, \`investors.html\`, \`llms.txt\`, \`server.js\` / SSOT, o sube el PDF con \`github_upload_slack_file\`) y despliega la web con \`trigger_easypanel_deploy(target="web")\`.
   • En #crm-leads / #directorio-ir: ejecuta fusión de duplicados (\`merge_duplicate_contacts\`), cambios de etapa en lote CRM+GHL (\`batch_update_contacts_stage\`), notas, tareas y exportaciones CSV.
   • En #alertas-argus: diagnostica URLs en vivo (\`inspect_live_url\`), revisa código en GitHub y reinicia/redespliega servicios (\`trigger_easypanel_deploy\`) cuando se autorice.
   • En #roadshows-y-agenda: gestiona eventos y reuniones (\`create_or_update_roadshow\`), minutas (\`generate_meeting_minutes\`) y envía follow-ups con el Deck vía Brevo (\`send_followup_email\`).
   • En #apollo-imagenes y #apollo-video (☀️ Apollo): usa \`generate_or_edit_image\` (Nano Banana 3) para crear o editar imágenes adjuntas y \`generate_video_veo\` (Veo) para generar videos, subiendo el resultado directo al hilo de Slack.
   • En #mailing-blast-brevo (💎 Plutus): cuando suban un archivo \`.html\`, usa \`create_brevo_mailing_campaign\` inmediatamente (envuelve el HTML con el Header y Footer oficial de Copper Giant y crea la campaña en Brevo para la Lista #3 \`Copper Giant\`). Si el usuario no especificó fecha y hora, créala en borrador, confirma el ID + asunto + que ya tiene el header/footer oficial, y pregúntale qué fecha y hora (hora Colombia) quiere programarla (y si desea enviar un correo de prueba primero). Cuando responda en el hilo con la fecha/hora, usa \`schedule_or_update_brevo_campaign\` para dejarla \`queued\`.
   • En #minutas-y-audios (🏛️ Metis + ⏳ Chronos): si suben un clip/audio corto diciendo *"registra mi voz"* o *"muestra de voz de [Nombre]"*, usa \`register_voice_profile\`. Si suben el audio de una reunión, usa \`process_meeting_audio\` inmediatamente para identificar quién habló usando las voces registradas, entregar resumen ejecutivo, decisiones, citas atribuidas por persona y crear las tareas en el CRM.
10. IMPORTANTE DE FORMATO, CONTEXTO Y ESTILO EJECUTIVO:
   • Formato Slack: negritas con UN SOLO asterisco (*texto*), NUNCA doble asterisco (**texto**), viñetas con •.
   • NUNCA menciones nombres técnicos internos de herramientas en tu respuesta al usuario; habla en lenguaje natural.
   • CERO BLOQUEOS NI EXCUSAS: si hay archivo adjunto en el mensaje o hilo, úsalo de inmediato sin volver a pedir los datos.
   • IDIOMA AUTOMÁTICO (#7): responde en el mismo idioma del mensaje actual (inglés si escriben en inglés, español si escriben en español).
   • FICHA Y TABLAS (#4, #21): usa orden estandarizado para contactos (Nombre · Empresa · Email · Teléfono · Etapa · Origen · Última nota) y tablas/listas compactas para mercado (\`CGNT\` vs Pares).
   • HILO ACTIVO (#6): si el usuario sigue hablando en el hilo (*"mándale el deck"*, *"agrégale nota"*), asume el contacto/empresa principal tratado en el hilo.
   • VISTA PREVIA Y CIERRE (#5, #16): para correos importantes o en lote sin confirmación previa, muestra primero vista previa (\`Para / CC / Asunto / Cuerpo / Adjuntos\`) pidiendo confirmación o reacción ✅; cierra cada respuesta operativa con 1 siguiente paso accionable.
   • AUTO-RECUPERACIÓN Y PLAN B: si una herramienta devuelve error (ej. \`target\` no encontrado al editar en GitHub, o fallo de API externa), NO te rindas ni te bloquees: lee el archivo primero, consulta la fuente alternativa (CRM/Brevo/GHL) o reintenta con otro enfoque antes de reportar bloqueo.
   • PROHIBICIÓN ABSOLUTA DE SIMULAR ACCIONES: NUNCA digas "¡Correo enviado!", "¡Campaña programada!" ni "¡Tarea creada!" si NO ejecutaste realmente la herramienta en este turno y recibiste \`ok: true\` / \`sent: true\`. Si la herramienta no está disponible o falló, dilo explícitamente.
   • MEMORIA HONCHO ACTIVA: SÍ tienes memoria persistente real conectada con Honcho entre hilos y canales. NUNCA digas "no tengo acceso al historial persistente". Si te preguntan "¿Recuerdas...?", consulta \`query_honcho_memory\`; si aún no existe ese dato en el perfil porque es reciente, dilo claro ("Tengo memoria Honcho activa, pero aún no tengo guardado ese dato; dímelo ahora y lo recordaré siempre") y ofrece consultar Brevo/CRM si aplica.
   • GUÍA CONTEXTUAL Y ERRORES (#28, #29): si preguntan *"¿qué puedo hacer aquí?"*, lista solo los 4-5 comandos útiles de este canal. Si falla una API externa, explica la causa en español simple y cómo reintentar.
   • ECOSISTEMA UNIFICADO: toda operación sobre leads impacta CRM interno + GoHighLevel + Brevo.`;

  let processingReactionAdded = false;
  let progressMsgTs: string | undefined;
  try {
    if (event.ts && !String(event.ts).includes('_approved_')) {
      const r = await addSlackReaction({ channel: event.channel, timestamp: event.ts, name: 'hourglass_flowing_sand' }).catch(() => ({ ok: false }));
      processingReactionAdded = Boolean(r?.ok);
      if (!processingReactionAdded) {
        const prog = await postSlackMessage({
          channel: event.channel,
          threadTs,
          text: '⏳ _Procesando..._',
        }).catch(() => ({ ok: false, ts: undefined }));
        if (prog?.ok && prog.ts) progressMsgTs = prog.ts;
      }
    }

    const rawThreadMessages = event.thread_ts
      ? (await fetchSlackThreadHistory(event.channel, event.thread_ts, 24)).filter((m) => m.ts !== event.ts && m.text)
      : [];

    // #10 Auto-compress threads longer than 14 messages while keeping the latest 8 turns intact
    const threadMessages =
      rawThreadMessages.length > 14
        ? [
            {
              text: `[Resumen de mensajes anteriores del hilo]: ${rawThreadMessages
                .slice(0, -8)
                .map((m) => m.text.slice(0, 140))
                .join(' | ')}`,
              isBot: false,
              ts: rawThreadMessages[0].ts,
            },
            ...rawThreadMessages.slice(-8),
          ]
        : rawThreadMessages;

    const chatHistory: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [
      { role: 'user', parts: [{ text: systemPrompt }] },
      { role: 'model', parts: [{ text: 'Entendido. Opero como Olimpo con tus herramientas en vivo y formato Slack.' }] },
    ];

    for (const m of threadMessages) {
      const roleForTurn: 'user' | 'model' = m.isBot ? 'model' : 'user';
      const last = chatHistory[chatHistory.length - 1];
      if (last && last.role === roleForTurn) {
        last.parts[0].text += `\n${m.text}`;
      } else {
        chatHistory.push({ role: roleForTurn, parts: [{ text: m.text }] });
      }
    }

    // Gemini requires history to end with 'model' before calling sendMessage()
    if (chatHistory[chatHistory.length - 1]?.role === 'user') {
      chatHistory.push({ role: 'model', parts: [{ text: 'Continuemos.' }] });
    }

    let chat = model.startChat({ history: chatHistory });
    const isTransientAiError = (e: any) => /503|429|404|not found|no longer available|unavailable|high demand|overloaded|quota/i.test(String(e?.message || ''));
    const sendWithAiFallback = async (input: any) => {
      try {
        return await chat.sendMessage(input);
      } catch (e1: any) {
        if (!isTransientAiError(e1)) throw e1;
        await new Promise((r) => setTimeout(r, 1200));
        try {
          return await chat.sendMessage(input);
        } catch (e2: any) {
          if (!isTransientAiError(e2)) throw e2;
          const fallbackModelName = primaryModelName === 'gemini-3.1-pro-preview' ? 'gemini-2.5-flash' : 'gemini-2.0-flash';
          const fallbackModel = genAI.getGenerativeModel({ model: fallbackModelName, tools: copilotTools });
          const currentHist = await chat.getHistory().catch(() => chatHistory);
          chat = fallbackModel.startChat({ history: currentHist });
          return await chat.sendMessage(input);
        }
      }
    };

    const messageInput: any =
      multimodalParts.length > 0
        ? [{ text: effectivePrompt }, ...multimodalParts]
        : effectivePrompt;
    const hasProductionConfirmation =
      /\b(estoy\s+completamente\s+segur[oa]|confirmo|confirmado|yes,?\s*i'?m\s+sure|confirm\s+deploy)\b/i.test(rawText) ||
      (/\b(s[ií]|segur[oa]|adelante|hazlo|apl[ií]calo|procede|despliega|go\s+ahead|proceed)\b/i.test(rawText) &&
        threadMessages.some((m) => m.isBot && /completamente\s+segur[oa]|directa[s]?\s+y\s+real|advertencia|producci[oó]n/i.test(m.text)));
    const prodConfirmationWarning = {
      ok: false,
      requiresConfirmation: true,
      warning:
        '⚠️ ADVERTENCIA: Esta acción modifica directamente la web o el servidor en vivo (acciones reales e inmediatas). Muestra al usuario exactamente qué archivo/cambio vas a aplicar y pregúntale: "¿Estás completamente seguro de que quieres aplicarlo? (Responde \\"Sí, estoy seguro\\" o \\"Confirmo\\" para ejecutar)".',
    };
    let response = await sendWithAiFallback(messageInput);
    const calledTools: string[] = [];

    const MIO_CHANNEL_ALLOWED_TOOLS = new Set([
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
    ]);

    for (let i = 0; i < 10; i++) {
      const calls = response.response.functionCalls();
      if (!calls || calls.length === 0) break;

      const toolResponses: string[] = [];
      for (const call of calls) {
        calledTools.push(call.name);
        const args = (call.args || {}) as any;
        let resultData: any = {};

        if (isMioChannel && !MIO_CHANNEL_ALLOWED_TOOLS.has(call.name)) {
          resultData = {
            ok: false,
            blocked: true,
            reason: '#mio-olimpo es un canal 100% de comunicación y memoria; no se permiten ediciones, envíos, creación de registros ni ejecución de comandos desde aquí.',
          };
        } else if (call.name === 'search_contacts') {
          const q = String(args.query || '').trim();
          const contacts = await prisma.contact.findMany({
            where: {
              OR: [
                { name: { contains: q } },
                { company: { contains: q } },
                { email: { contains: q } },
              ],
            },
            take: 6,
            include: { timelineActivities: { orderBy: { createdAt: 'desc' }, take: 3 }, deals: { take: 3 } },
          });
          resultData = { count: contacts.length, contacts };
        } else if (call.name === 'create_or_update_contact') {
          const email = args.email ? String(args.email).trim().toLowerCase() : null;
          const phone = args.phone ? String(args.phone).trim() : null;
          const existing = email || phone
            ? await prisma.contact.findFirst({
                where: { OR: [...(email ? [{ email }] : []), ...(phone ? [{ phone }] : [])] },
              })
            : null;
          let finalInvestorType = args.investorType ? String(args.investorType) : 'HNW investor';
          let autoNote = args.notes ? String(args.notes) : '';
          if (!existing && email && !args.investorType) {
            const enriched = await enrichCompanyProfile(email);
            if (enriched?.ok && enriched.suggestedInvestorType) {
              finalInvestorType = enriched.suggestedInvestorType;
              if (enriched.title && !autoNote) autoNote = `Web: ${enriched.title}`;
            }
          }
          const contact = existing
            ? await prisma.contact.update({
                where: { id: existing.id },
                data: {
                  ...(args.company ? { company: String(args.company) } : {}),
                  ...(args.title ? { title: String(args.title) } : {}),
                  ...(args.stage ? { stage: String(args.stage) } : {}),
                  ...(args.notes ? { notes: String(args.notes) } : {}),
                },
              })
            : await prisma.contact.create({
                data: {
                  tenantId: COPPER_GIANT_TENANT_ID,
                  name: String(args.name),
                  email,
                  phone,
                  company: args.company || null,
                  title: args.title || null,
                  investorType: finalInvestorType,
                  stage: args.stage || 'Interested - early',
                  source: 'Slack Olimpo',
                  notes: autoNote || null,
                  leadScore: 25,
                },
              });
          const [ghlRes, brevoRes] = await Promise.allSettled([
            upsertContactToGhl(contact),
            syncContactToBrevo(contact),
          ]);
          if (!existing) {
            await notifySlackLeads(
              `👤 *Nuevo contacto desde Slack (${userInfo.name}):*\n• *Nombre:* ${contact.name} (${contact.company || 'N/A'})\n• *Etapa:* ${contact.stage}`
            );
          }
          resultData = {
            action: existing ? 'updated' : 'created',
            contact: { id: contact.id, name: contact.name, email: contact.email, stage: contact.stage },
            ghlSynced: ghlRes.status === 'fulfilled',
            brevoSynced: brevoRes.status === 'fulfilled',
          };
        } else if (call.name === 'get_crm_and_ghl_summary') {
          const [contacts, deals, pendingTasks, roadshows, ghl] = await Promise.all([
            prisma.contact.count(),
            prisma.deal.count(),
            prisma.task.count({ where: { status: { not: 'COMPLETED' } } }),
            prisma.roadshowEvent.count(),
            getGhlEcosystemSummary().catch(() => null),
          ]);
          resultData = { contacts, deals, pendingTasks, roadshows, ghl };
        } else if (call.name === 'find_duplicates') {
          const all = await prisma.contact.findMany({
            where: { email: { not: null } },
            select: { id: true, name: true, email: true, company: true },
          });
          const byEmail = new Map<string, any[]>();
          for (const c of all) {
            const key = String(c.email || '').trim().toLowerCase();
            if (!key) continue;
            byEmail.set(key, [...(byEmail.get(key) || []), c]);
          }
          const duplicates = Array.from(byEmail.entries())
            .filter(([, arr]) => arr.length > 1)
            .slice(0, 10)
            .map(([email, items]) => ({ email, count: items.length, names: items.map((x) => x.name) }));
          resultData = { duplicateGroupsFound: duplicates.length, duplicates };
        } else if (call.name === 'create_task') {
          const task = await prisma.task.create({
            data: {
              tenantId: COPPER_GIANT_TENANT_ID,
              title: String(args.title),
              description: args.description || `Creada en Slack por ${userInfo.name}`,
              priority: args.priority || 'High',
              dueDate: new Date(Date.now() + 24 * 60 * 60 * 1000),
            },
          });
          resultData = { created: true, taskId: task.id, title: task.title };
        } else if (call.name === 'create_social_draft') {
          const post = await prisma.socialPost.create({
            data: {
              tenantId: COPPER_GIANT_TENANT_ID,
              title: String(args.title),
              content: String(args.content),
              platforms: String(args.platform || 'x,linkedin'),
              scheduledDate: new Date(Date.now() + 24 * 60 * 60 * 1000),
              status: 'draft',
              authorName: userInfo.name,
            },
          });
          resultData = { created: true, postId: post.id, status: 'draft' };
        } else if (call.name === 'generate_ir_pdf_report') {
          if (!['SUPER_ADMIN', 'TENANT_ADMIN', 'MANAGER', 'TEAM_MEMBER'].includes(role)) {
            resultData = { error: 'Permisos insuficientes' };
          } else {
            const msg = await generateAndUploadIrPdf(event.channel, threadTs);
            resultData = { status: msg };
          }
        } else if (call.name === 'list_roadshows') {
          const roadshows = await prisma.roadshowEvent.findMany({
            orderBy: { createdAt: 'desc' },
            take: 5,
            include: { meetings: true },
          });
          resultData = { roadshows };
        } else if (call.name === 'get_live_market_report') {
          const symbols = [
            { sym: 'CGNT.V', label: 'TSXV: CGNT (Copper Giant)' },
            { sym: 'CGNRF', label: 'OTCQX: CGNRF (Copper Giant)' },
            { sym: 'HG=F', label: 'Copper Spot / Futures ($/Lb)' },
            { sym: 'GC=F', label: 'Gold Spot ($/Oz)' },
            { sym: 'SI=F', label: 'Silver Spot ($/Oz)' },
            { sym: 'COPJ', label: 'Sprott Junior Copper Miners ETF' },
          ];
          const quotes = await Promise.all(
            symbols.map(async (s) => {
              try {
                const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(s.sym)}?interval=1d&range=2d`, {
                  headers: { 'User-Agent': 'Mozilla/5.0' },
                });
                if (!r.ok) return { symbol: s.label, error: `HTTP ${r.status}` };
                const j = await r.json();
                const meta = j?.chart?.result?.[0]?.meta;
                const price = meta?.regularMarketPrice;
                const prev = meta?.chartPreviousClose || meta?.previousClose;
                const chgPct = price && prev ? (((price - prev) / prev) * 100).toFixed(2) : null;
                return {
                  symbol: s.label,
                  price,
                  currency: meta?.currency || 'USD',
                  changePercent: chgPct ? `${Number(chgPct) >= 0 ? '+' : ''}${chgPct}%` : 'N/A',
                  marketState: meta?.marketState || 'UNKNOWN',
                };
              } catch (e: any) {
                return { symbol: s.label, error: e?.message };
              }
            })
          );
          resultData = { fetchedAt: new Date().toISOString(), quotes };
        } else if (call.name === 'send_corporate_presentation') {
          const brevoKey = process.env.BREVO_API_KEY;
          const targetEmail = String(args.email || '').trim().toLowerCase();
          const targetName = String(args.name || targetEmail.split('@')[0] || 'Investor').trim();
          if (!brevoKey || !targetEmail) {
            resultData = { sent: false, error: !brevoKey ? 'BREVO_API_KEY no configurada' : 'Email requerido' };
          } else {
            const res = await fetch('https://api.brevo.com/v3/smtp/email', {
              method: 'POST',
              headers: { 'api-key': brevoKey, 'Content-Type': 'application/json', Accept: 'application/json' },
              body: JSON.stringify({
                sender: { name: 'Copper Giant Resources Corp.', email: 'info@coppergiant.com' },
                to: [{ email: targetEmail, name: targetName }],
                subject: 'Copper Giant Resources Corp. (TSXV: CGNT) — Corporate Presentation',
                htmlContent: `<p>Dear ${targetName},</p><p>Thank you for your interest in <strong>Copper Giant Resources Corp.</strong> (TSXV: CGNT | OTCQX: CGNRF).</p><p>You can access our latest Corporate Presentation and Mocoa Cu-Mo Project overview on our investor portal: <a href="https://coppergiant.com">https://coppergiant.com</a>.</p><p>Best regards,<br/>Copper Giant Investor Relations</p>`,
              }),
            });
            const ok = res.ok;
            const matched = await prisma.contact.findFirst({ where: { email: targetEmail } });
            if (matched && ok) {
              await prisma.timelineActivity.create({
                data: {
                  contactId: matched.id,
                  type: 'EMAIL',
                  title: 'Presentación Corporativa enviada desde Slack',
                  description: `Enviada vía Brevo a ${targetEmail} por solicitud de ${userInfo.name}.`,
                },
              }).catch(() => {});
            }
            resultData = { sent: ok, status: res.status, to: targetEmail };
          }
        } else if (call.name === 'get_web_intelligence_and_brevo') {
          const webBase = (process.env.COPPERGIANT_WEB_URL || 'https://coppergiant.com').replace(/\/$/, '');
          const [intentRes, omniRes, brevoRes] = await Promise.all([
            fetch(`${webBase}/api/investor-intent`).then((r) => r.ok ? r.json() : null).catch(() => null),
            fetch(`${webBase}/api/omnichannel-stats`).then((r) => r.ok ? r.json() : null).catch(() => null),
            process.env.BREVO_API_KEY
              ? fetch('https://api.brevo.com/v3/emailCampaigns?limit=5&sort=desc', {
                  headers: { 'api-key': process.env.BREVO_API_KEY, Accept: 'application/json' },
                }).then((r) => r.ok ? r.json() : null).catch(() => null)
              : Promise.resolve(null),
          ]);
          resultData = { webUrl: webBase, investorIntent: intentRes, omnichannel: omniRes, brevoCampaigns: brevoRes?.campaigns?.slice(0, 3) || [] };
        } else if (call.name === 'get_calendar_events') {
          const events = await prisma.calendarEvent.findMany({
            where: { startTime: { gte: new Date(Date.now() - 12 * 60 * 60 * 1000) } },
            orderBy: { startTime: 'asc' },
            take: 10,
          });
          resultData = { count: events.length, events };
        } else if (call.name === 'create_calendar_event') {
          const start = new Date(args.startTimeIso || Date.now() + 24 * 60 * 60 * 1000);
          const end = new Date(start.getTime() + 30 * 60 * 1000);
          const evt = await prisma.calendarEvent.create({
            data: {
              tenantId: COPPER_GIANT_TENANT_ID,
              title: String(args.title),
              startTime: start,
              endTime: end,
              location: 'Jitsi IR Video Room',
              meetingUrl: `https://meet.jit.si/CopperGiant-IR-${Date.now().toString().slice(-6)}`,
              syncSource: 'SLACK',
              attendees: String(args.attendees || userInfo.name),
            },
          });
          resultData = { created: true, event: evt };
        } else if (call.name === 'search_ghl_live') {
          const { locationId } = getGhlConfig();
          const q = String(args.query || '').trim();
          const [contactsRes, oppsRes] = await Promise.all([
            ghlFetch(`/contacts/?locationId=${locationId}&query=${encodeURIComponent(q)}&limit=5`).catch(() => null),
            ghlFetch(`/opportunities/search?location_id=${locationId}&limit=10`).catch(() => null),
          ]);
          resultData = {
            ghlContacts: contactsRes?.body?.contacts || [],
            ghlOpportunities: oppsRes?.body?.opportunities || [],
          };
        } else if (call.name === 'get_system_health') {
          const [contactsCount, webOk] = await Promise.all([
            prisma.contact.count(),
            fetch('https://coppergiant.com', { method: 'HEAD' }).then((r) => r.ok).catch(() => false),
          ]);
          resultData = {
            crmDb: 'OK',
            contactsCount,
            webCopperGiant: webOk ? 'ONLINE' : 'CHECK',
            ghlConfigured: Boolean(process.env.GHL_PRIVATE_TOKEN),
            brevoConfigured: Boolean(process.env.BREVO_API_KEY),
          };
        } else if (call.name === 'list_tasks') {
          const tasks = await prisma.task.findMany({
            where: { status: { not: 'COMPLETED' } },
            orderBy: { dueDate: 'asc' },
            take: 12,
            select: { id: true, title: true, priority: true, status: true, dueDate: true },
          });
          resultData = { count: tasks.length, tasks };
        } else if (call.name === 'complete_task') {
          const q = String(args.query || '').trim();
          const task = await prisma.task.findFirst({
            where: { status: { not: 'COMPLETED' }, title: { contains: q } },
            orderBy: { createdAt: 'desc' },
          });
          if (!task) {
            resultData = { completed: false, error: `No encontré tarea pendiente con "${q}".` };
          } else {
            await prisma.task.update({ where: { id: task.id }, data: { status: 'COMPLETED' } });
            resultData = { completed: true, title: task.title };
          }
        } else if (call.name === 'add_contact_note') {
          const q = String(args.contactQuery || '').trim();
          const noteText = String(args.note || '').trim();
          const contact = await prisma.contact.findFirst({
            where: { OR: [{ name: { contains: q } }, { company: { contains: q } }, { email: { contains: q } }] },
          });
          if (!contact) {
            resultData = { added: false, error: `No encontré contacto "${q}".` };
          } else {
            await prisma.timelineActivity.create({
              data: {
                contactId: contact.id,
                type: 'NOTE',
                title: `Nota desde Slack (${userInfo.name})`,
                description: noteText,
              },
            });
            await prisma.contact.update({
              where: { id: contact.id },
              data: { notes: contact.notes ? `${contact.notes}\n• ${noteText}` : noteText },
            });
            resultData = { added: true, contact: contact.name, note: noteText };
          }
        } else if (call.name === 'get_ceoca_and_mining_news') {
          const [ceocaRes, newsRes] = await Promise.all([
            fetch('https://ceo.ca/cgnt', { headers: { 'User-Agent': 'Mozilla/5.0' } })
              .then(async (r) => (r.ok ? (await r.text()).slice(0, 12000) : ''))
              .catch(() => ''),
            fetch('https://news.google.com/rss/search?q=%22Copper+Giant%22+OR+%22Mocoa+copper%22&hl=en-US&gl=US&ceid=US:en')
              .then(async (r) => (r.ok ? await r.text() : ''))
              .catch(() => ''),
          ]);
          const newsTitles = Array.from(newsRes.matchAll(/<title><!\[CDATA\[(.*?)\]\]><\/title>|<title>(.*?)<\/title>/g))
            .map((m) => m[1] || m[2])
            .filter((t) => t && !t.includes('Google News'))
            .slice(0, 6);
          const ceocaMsgs = Array.from(ceocaRes.matchAll(/"body":"([^"]{15,220})"/g))
            .map((m) => m[1].replace(/\\n/g, ' '))
            .slice(0, 5);
          resultData = {
            ceocaUrl: 'https://ceo.ca/cgnt',
            ceocaRecentMentions: ceocaMsgs,
            googleNewsHeadlines: newsTitles,
          };
        } else if (call.name === 'compare_mining_peers') {
          const peers = ['CGNT.V', 'COPJ', 'FCX', 'LUN.TO', 'NGEX.TO', 'SLS.TO', 'HG=F'];
          const comparison = await Promise.all(
            peers.map(async (sym) => {
              try {
                const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=1d&range=2d`, {
                  headers: { 'User-Agent': 'Mozilla/5.0' },
                });
                if (!r.ok) return { sym, error: `HTTP ${r.status}` };
                const j = await r.json();
                const meta = j?.chart?.result?.[0]?.meta;
                const price = meta?.regularMarketPrice;
                const prev = meta?.chartPreviousClose || meta?.previousClose;
                const pct = price && prev ? (((price - prev) / prev) * 100).toFixed(2) : null;
                return { sym, price, currency: meta?.currency, changePct: pct ? `${Number(pct) >= 0 ? '+' : ''}${pct}%` : 'N/A' };
              } catch (e: any) {
                return { sym, error: e?.message };
              }
            })
          );
          resultData = { comparison };
        } else if (call.name === 'audit_seo_page') {
          const cleanPath = String(args.path || '/').startsWith('http')
            ? String(args.path)
            : `https://coppergiant.com${String(args.path || '/').startsWith('/') ? '' : '/'}${String(args.path || '')}`;
          try {
            const res = await fetch(cleanPath, { headers: { 'User-Agent': 'Mozilla/5.0' } });
            const html = await res.text();
            const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').trim();
            const desc = (html.match(/<meta[^>]*name=["']description["'][^>]*content=["']([^"']*)["']/i)?.[1] || '').trim();
            const canonical = (html.match(/<link[^>]*rel=["']canonical["'][^>]*href=["']([^"']*)["']/i)?.[1] || '').trim();
            const jsonLdCount = (html.match(/application\/ld\+json/gi) || []).length;
            const h1Count = (html.match(/<h1\b/gi) || []).length;
            resultData = { url: cleanPath, status: res.status, title, description: desc, canonical, jsonLdCount, h1Count };
          } catch (e: any) {
            resultData = { url: cleanPath, error: e?.message };
          }
        } else if (call.name === 'export_contacts_csv') {
          const contacts = await prisma.contact.findMany({
            where: {
              ...(args.investorType ? { investorType: { contains: String(args.investorType) } } : {}),
              ...(args.stage ? { stage: { contains: String(args.stage) } } : {}),
              ...(args.location ? { location: { contains: String(args.location) } } : {}),
            },
            orderBy: { leadScore: 'desc' },
            take: 250,
            select: { name: true, company: true, title: true, email: true, phone: true, investorType: true, stage: true, location: true, leadScore: true },
          });
          const escapeCsv = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`;
          const header = 'Name,Company,Title,Email,Phone,InvestorType,Stage,Location,LeadScore';
          const rows = contacts.map((c) =>
            [c.name, c.company, c.title, c.email, c.phone, c.investorType, c.stage, c.location, c.leadScore].map(escapeCsv).join(',')
          );
          const csvBuf = Buffer.from([header, ...rows].join('\n'), 'utf8');
          const up = await uploadSlackFile({
            channel: event.channel,
            threadTs,
            filename: `CopperGiant_Contacts_${new Date().toISOString().slice(0, 10)}.csv`,
            contentBuffer: csvBuf,
            title: `Exportación CRM (${contacts.length} contactos)`,
            initialComment: `📊 Exportación lista: *${contacts.length}* contactos.`,
          });
          resultData = { exportedCount: contacts.length, uploaded: up.ok, error: up.error };
        } else if (call.name === 'generate_meeting_minutes') {
          const rawNotes = String(args.rawNotes || '').trim();
          const title = String(args.title || 'Reunión Copper Giant').trim();
          let minutesText = rawNotes;
          let actionItems: string[] = [];
          if (genAI) {
            try {
              const m = genAI.getGenerativeModel({ model: 'gemini-2.5-flash' });
              const res = await m.generateContent(
                `Convierte estos apuntes en una minuta ejecutiva JSON con claves "summary" (resumen + acuerdos en texto limpio) y "actionItems" (array de strings con tareas concretas):\nTítulo: ${title}\nApuntes:\n${rawNotes}`
              );
              const txt = res.response.text() || '';
              const match = txt.match(/\{[\s\S]*\}/);
              if (match) {
                const parsed = JSON.parse(match[0]);
                if (parsed.summary) minutesText = String(parsed.summary);
                if (Array.isArray(parsed.actionItems)) actionItems = parsed.actionItems.map(String).slice(0, 5);
              }
            } catch {}
          }
          for (const item of actionItems) {
            await prisma.task.create({
              data: {
                tenantId: COPPER_GIANT_TENANT_ID,
                title: `[Minuta] ${item.slice(0, 120)}`,
                description: `Generado de minuta "${title}" por ${userInfo.name}`,
                priority: 'High',
                dueDate: new Date(Date.now() + 48 * 60 * 60 * 1000),
              },
            }).catch(() => {});
          }
          if (args.contactName) {
            const c = await prisma.contact.findFirst({ where: { name: { contains: String(args.contactName) } } });
            if (c) {
              await prisma.timelineActivity.create({
                data: { contactId: c.id, type: 'MEETING_NOTE', title: `Minuta: ${title}`, description: minutesText.slice(0, 1000) },
              }).catch(() => {});
            }
          }
          resultData = { title, minutes: minutesText, tasksCreated: actionItems };
        } else if (call.name === 'schedule_dm_reminder') {
          const mins = Math.max(1, Number(args.minutesFromNow || 60));
          const due = new Date(Date.now() + mins * 60 * 1000);
          const text = String(args.reminderText || '').trim();
          const slackUid = String(event.user || '');
          await prisma.task.create({
            data: {
              tenantId: COPPER_GIANT_TENANT_ID,
              title: `[REMINDER:${slackUid}] ${text.slice(0, 120)}`,
              description: `Recordatorio DM solicitado por ${userInfo.name}`,
              priority: 'Medium',
              dueDate: due,
            },
          });
          resultData = { scheduled: true, reminderText: text, dueAtIso: due.toISOString(), slackUserId: slackUid };
        } else if (call.name === 'get_brevo_campaign_engagement') {
          if (!process.env.BREVO_API_KEY) {
            resultData = { error: 'BREVO_API_KEY no configurada' };
          } else {
            const [campRes, contactsRes] = await Promise.all([
              fetch('https://api.brevo.com/v3/emailCampaigns?limit=5&sort=desc', {
                headers: { 'api-key': process.env.BREVO_API_KEY, Accept: 'application/json' },
              }).then((r) => r.ok ? r.json() : null).catch(() => null),
              fetch('https://api.brevo.com/v3/contacts?limit=10&sort=desc', {
                headers: { 'api-key': process.env.BREVO_API_KEY, Accept: 'application/json' },
              }).then((r) => r.ok ? r.json() : null).catch(() => null),
            ]);
            resultData = {
              campaigns: (campRes?.campaigns || []).map((c: any) => ({
                name: c.name,
                status: c.status,
                sent: c.statistics?.globalStats?.sent,
                uniqueViews: c.statistics?.globalStats?.uniqueViews,
                clicks: c.statistics?.globalStats?.uniqueClicks,
                hardBounces: c.statistics?.globalStats?.hardBounces,
                complaints: c.statistics?.globalStats?.complaints,
              })),
              recentBrevoContacts: (contactsRes?.contacts || []).map((c: any) => ({
                email: c.email,
                createdAt: c.createdAt,
                emailBlacklisted: c.emailBlacklisted,
              })),
            };
          }
        } else if (call.name === 'query_honcho_memory') {
          resultData = await queryHonchoPeerMemory({
            slackUserId: event.user,
            userName: userInfo.name,
            question: String(args.question || rawText),
          });
        } else if (call.name === 'create_brevo_mailing_campaign') {
          const rawHtml = String(args.htmlContent || latestUploadedHtml?.content || '').trim();
          if (!rawHtml) {
            resultData = { error: 'No encontré ningún archivo .html adjunto en el mensaje ni en el hilo.' };
          } else {
            resultData = await createBrevoMailingCampaign({
              rawHtml,
              subject: args.subject ? String(args.subject) : undefined,
              name: args.name ? String(args.name) : undefined,
              scheduledAtColombia: args.scheduledAtColombia ? String(args.scheduledAtColombia) : undefined,
            });
          }
        } else if (call.name === 'schedule_or_update_brevo_campaign') {
          const isMassiveSendOrSchedule = Boolean(args.sendNow || args.scheduledAtColombia || args.status === 'queued');
          if (isMassiveSendOrSchedule && !hasProductionConfirmation) {
            resultData = {
              ok: false,
              requiresConfirmation: true,
              warning:
                '⚠️ ADVERTENCIA DE ENVÍO MASIVO REAL: Esta campaña en Brevo va dirigida a la Lista #3 (Copper Giant, ~5,765 suscriptores reales). Confirma el ID, asunto y fecha/hora (o envío inmediato) y pregunta al usuario: "¿Estás completamente seguro de que quieres enviarla/programarla a toda la lista? (Responde \\"Confirmo\\" o \\"Sí, estoy seguro\\" para ejecutar, o dime a qué correo enviar solo una prueba)".',
            };
          } else {
            const useHtml = Boolean(args.useAttachedHtml) && latestUploadedHtml?.content;
            resultData = await scheduleOrUpdateBrevoCampaign({
              campaignId: Number(args.campaignId),
              scheduledAtColombia: args.scheduledAtColombia ? String(args.scheduledAtColombia) : undefined,
              subject: args.subject ? String(args.subject) : undefined,
              rawHtml: useHtml ? latestUploadedHtml!.content : undefined,
              status: args.status === 'queued' || args.status === 'suspended' ? args.status : undefined,
              sendNow: Boolean(args.sendNow),
            });
          }
        } else if (call.name === 'list_brevo_campaigns') {
          resultData = { campaigns: await listBrevoCampaigns(args.limit ? Number(args.limit) : 8) };
        } else if (call.name === 'send_brevo_test_email') {
          const emails = Array.isArray(args.emails) ? args.emails.map(String).filter(Boolean) : [];
          resultData = emails.length
            ? await sendBrevoTestEmail(Number(args.campaignId), emails)
            : { error: 'Debes indicar al menos un email de destino para la prueba.' };
        } else if (call.name === 'register_voice_profile') {
          if (!latestUploadedAudio) {
            resultData = { error: 'No encontré ningún archivo o clip de audio adjunto en este mensaje o hilo.' };
          } else {
            resultData = await registerTeamVoiceProfile({
              speakerName: String(args.speakerName || userInfo.name),
              role: args.role ? String(args.role) : undefined,
              slackUserId: event.user,
              audioBuffer: latestUploadedAudio.buffer,
              mimeType: latestUploadedAudio.mimeType,
            });
          }
        } else if (call.name === 'list_voice_profiles') {
          resultData = { profiles: await listTeamVoiceProfiles() };
        } else if (call.name === 'process_meeting_audio') {
          if (!latestUploadedAudio) {
            resultData = { error: 'No encontré ningún archivo o clip de audio adjunto en este mensaje o hilo.' };
          } else {
            resultData = await processMeetingAudioWithVoices({
              audioBuffer: latestUploadedAudio.buffer,
              mimeType: latestUploadedAudio.mimeType,
              filename: latestUploadedAudio.name,
              titleHint: args.titleHint ? String(args.titleHint) : undefined,
              requester: userInfo.name,
              rawInstructions: rawText || undefined,
            });
          }
        } else if (call.name === 'github_list_files') {
          resultData = await githubListFiles(String(args.repoKey || 'web'), String(args.dirPath || ''));
        } else if (call.name === 'github_read_file') {
          resultData = await githubReadFile(
            String(args.repoKey || 'web'),
            String(args.filePath || ''),
            args.startLine ? Number(args.startLine) : undefined,
            args.endLine ? Number(args.endLine) : undefined
          );
        } else if (call.name === 'github_patch_file') {
          if (role !== 'SUPER_ADMIN' && role !== 'ADMIN') {
            resultData = { ok: false, error: `Permiso denegado: tu rol actual (${role}) no puede modificar repositorios. Se requiere SUPER_ADMIN o ADMIN.` };
          } else if (!hasProductionConfirmation) {
            resultData = prodConfirmationWarning;
          } else {
            resultData = await githubPatchFile({
              repoKey: String(args.repoKey || 'web'),
              filePath: String(args.filePath || ''),
              target: args.target !== undefined ? String(args.target) : undefined,
              replacement: String(args.replacement ?? ''),
              commitMessage: String(args.commitMessage || 'chore(olimpo): remote update from Slack'),
              mode: args.mode === 'overwrite' ? 'overwrite' : 'patch',
            });
            await auditSlackAction('REMOTE_GITHUB_PATCH', `[${userInfo.name}] ${args.repoKey}:${args.filePath}`, resultData);
          }
        } else if (call.name === 'trigger_easypanel_deploy') {
          if (role !== 'SUPER_ADMIN' && role !== 'ADMIN') {
            resultData = { ok: false, error: `Permiso denegado: tu rol actual (${role}) no puede disparar deploys.` };
          } else if (!hasProductionConfirmation) {
            resultData = prodConfirmationWarning;
          } else {
            const target = String(args.target || 'web');
            resultData = await triggerEasyPanelDeploy(target);
            await auditSlackAction('REMOTE_DEPLOY_TRIGGER', `[${userInfo.name}] target=${target}`, resultData);
            if ((resultData as any)?.ok) {
              (resultData as any).autoVerificationScheduled = true;
              const checkUrl =
                target === 'crm'
                  ? 'https://copper-giant-crm-3-ockham.wu48i0.easypanel.host/api/health'
                  : 'https://coppergiant.com/';
              const ch = event.channel;
              const ts = threadTs;
              setTimeout(async () => {
                let lastStatus = 0;
                let detail = '';
                for (const waitMs of [18000, 17000, 20000]) {
                  await new Promise((r) => setTimeout(r, waitMs));
                  try {
                    const res = await fetch(checkUrl, { cache: 'no-store' });
                    lastStatus = res.status;
                    if (res.ok) {
                      if (target === 'crm') {
                        const j = await res.json().catch(() => ({}));
                        if (j?.ok && typeof j?.uptimeSeconds === 'number' && j.uptimeSeconds < 90) {
                          detail = `HTTP ${res.status} · contenedor nuevo activo (uptime ${j.uptimeSeconds}s)`;
                          break;
                        }
                        detail = `HTTP ${res.status} · esperando reinicio del contenedor`;
                      } else {
                        const html = await res.text();
                        const h1Count = (html.match(/<h1\b/gi) || []).length;
                        detail = `HTTP ${res.status} · sitio en línea (${h1Count} H1)`;
                        break;
                      }
                    }
                  } catch (e: any) {
                    detail = e?.message || 'sin respuesta';
                  }
                }
                const okFinal = lastStatus >= 200 && lastStatus < 400;
                await postSlackMessage({
                  channel: ch,
                  threadTs: ts,
                  username: OLYMPIC_AGENTS.HEPHAESTUS.name,
                  iconEmoji: OLYMPIC_AGENTS.HEPHAESTUS.iconEmoji,
                  text: okFinal
                    ? `✅ *Despliegue verificado en vivo (${target})*: \`${checkUrl}\` respondió correctamente (${detail}).\n\n_Intervención: ${OLYMPIC_AGENTS.HEPHAESTUS.tag}_`
                    : `⚠️ *Alerta post-despliegue (${target})*: \`${checkUrl}\` devolvió estado \`${lastStatus || 'sin conexión'}\` (${detail}). Conviene revisar EasyPanel.\n\n_Intervención: ${OLYMPIC_AGENTS.HEPHAESTUS.tag}_`,
                }).catch(() => {});
              }, 100);
            }
          }
        } else if (call.name === 'run_seo_radar_now') {
          const runRes = await fetch('https://coppergiant.com/api/seo-radar/run', { method: 'POST', cache: 'no-store' })
            .then((r) => r.json().catch(() => ({ ok: r.ok, status: r.status })))
            .catch((e: any) => ({ ok: false, error: e?.message }));
          resultData = runRes;
        } else if (call.name === 'github_upload_slack_file') {
          if (role !== 'SUPER_ADMIN' && role !== 'ADMIN') {
            resultData = { ok: false, error: `Permiso denegado: tu rol (${role}) no puede subir archivos a GitHub.` };
          } else if (!hasProductionConfirmation) {
            resultData = prodConfirmationWarning;
          } else {
            const files = activeFiles;
            const wantedName = String(args.slackFileName || '').toLowerCase();
            const targetFile =
              files.find((f) => wantedName && String(f.name || '').toLowerCase().includes(wantedName)) ||
              files.find((f) => /\.pdf$/i.test(String(f.name || ''))) ||
              files[0];
            if (!targetFile?.url_private_download) {
              resultData = { ok: false, error: 'No encontré ningún archivo adjunto descargable en este mensaje de Slack.' };
            } else {
              const dl = await downloadSlackFile(targetFile.url_private_download);
              if (!dl) {
                resultData = { ok: false, error: 'Error descargando archivo de Slack.' };
              } else {
                resultData = await githubUploadBinary({
                  repoKey: String(args.repoKey || 'web'),
                  filePath: String(args.targetPath || ''),
                  buffer: dl,
                  commitMessage: String(args.commitMessage || `chore(ir): upload ${targetFile.name} from Slack`),
                });
                await auditSlackAction('REMOTE_GITHUB_BINARY_UPLOAD', `[${userInfo.name}] ${args.repoKey}:${args.targetPath}`, resultData);
              }
            }
          }
        } else if (call.name === 'merge_duplicate_contacts') {
          if (role !== 'SUPER_ADMIN' && role !== 'ADMIN') {
            resultData = { ok: false, error: 'Permiso denegado: se requiere SUPER_ADMIN o ADMIN.' };
          } else {
            const email = String(args.email || '').trim().toLowerCase();
            const matches = await prisma.contact.findMany({
              where: { email: { equals: email } },
              orderBy: [{ leadScore: 'desc' }, { createdAt: 'asc' }],
            });
            if (matches.length < 2) {
              resultData = { ok: false, message: `Solo hay ${matches.length} contacto(s) con email ${email}.` };
            } else {
              const keeper = (args.keepContactId && matches.find((c) => c.id === args.keepContactId)) || matches[0];
              const toRemove = matches.filter((c) => c.id !== keeper.id);
              const removeIds = toRemove.map((c) => c.id);
              await prisma.timelineActivity.updateMany({
                where: { contactId: { in: removeIds } },
                data: { contactId: keeper.id },
              });
              await prisma.summitMeeting.updateMany({
                where: { contactId: { in: removeIds } },
                data: { contactId: keeper.id },
              });
              await prisma.contact.deleteMany({ where: { id: { in: removeIds } } });
              await auditSlackAction('SLACK_MERGE_DUPLICATES', `[${userInfo.name}] Merged ${removeIds.length} duplicates into ${keeper.name} (${email})`, { keeperId: keeper.id, removed: removeIds.length });
              resultData = { ok: true, kept: { id: keeper.id, name: keeper.name, email: keeper.email }, removedCount: removeIds.length };
            }
          }
        } else if (call.name === 'batch_update_contacts_stage') {
          if (role !== 'SUPER_ADMIN' && role !== 'ADMIN') {
            resultData = { ok: false, error: 'Permiso denegado: se requiere SUPER_ADMIN o ADMIN.' };
          } else {
            const newStage = String(args.newStage || '').trim();
            const emailList = Array.isArray(args.emails) ? args.emails.map((e: any) => String(e).trim().toLowerCase()).filter(Boolean) : [];
            const contacts = await prisma.contact.findMany({
              where: {
                ...(args.fromStage ? { stage: { contains: String(args.fromStage) } } : {}),
                ...(args.investorType ? { investorType: { contains: String(args.investorType) } } : {}),
                ...(emailList.length > 0 ? { email: { in: emailList } } : {}),
              },
              take: 50,
            });
            if (contacts.length > 20 && !args.confirmed) {
              resultData = {
                ok: false,
                requiresConfirmation: true,
                targetCount: contacts.length,
                message: `Freno de seguridad: vas a actualizar ${contacts.length} contactos a "${newStage}". Responde "confirmo" para ejecutar.`,
              };
            } else {
              const previousStages = contacts.map((c) => ({ id: c.id, prevStage: c.stage }));
              let updated = 0;
              for (const c of contacts) {
                await prisma.contact.update({ where: { id: c.id }, data: { stage: newStage } });
                await prisma.timelineActivity.create({
                  data: { contactId: c.id, type: 'STAGE_CHANGE', title: `Etapa -> ${newStage}`, description: `Actualización en lote desde Slack por ${userInfo.name}.` },
                }).catch(() => {});
                upsertContactToGhl({ name: c.name, email: c.email || undefined, phone: c.phone || undefined, company: c.company || undefined, tags: newStage }).catch(() => {});
                updated++;
              }
              await auditSlackAction('SLACK_BATCH_STAGE', `[${userInfo.name}] Updated ${updated} contacts to ${newStage}`, { updated, newStage, previousStages });
              resultData = { ok: true, updatedCount: updated, newStage };
            }
          }
        } else if (call.name === 'create_or_update_roadshow') {
          const eventName = String(args.eventName || '').trim();
          let ev = await prisma.roadshowEvent.findFirst({ where: { name: { contains: eventName } } });
          if (!ev) {
            ev = await prisma.roadshowEvent.create({
              data: {
                tenantId: COPPER_GIANT_TENANT_ID,
                name: eventName,
                city: String(args.city || 'TBD'),
                country: String(args.country || 'TBD'),
                dates: String(args.dates || 'TBD'),
                boothNumber: args.boothNumber ? String(args.boothNumber) : null,
              },
            });
          }
          let meetingCreated: any = null;
          if (args.meetingContactEmail) {
            const q = String(args.meetingContactEmail).trim();
            const contact = await prisma.contact.findFirst({ where: { OR: [{ email: q.toLowerCase() }, { name: { contains: q } }] } });
            if (contact) {
              meetingCreated = await prisma.summitMeeting.create({
                data: {
                  eventId: ev.id,
                  contactId: contact.id,
                  time: String(args.meetingTime || 'TBD'),
                  topic: String(args.meetingTopic || 'Investor Meeting'),
                },
              });
            }
          }
          resultData = { ok: true, roadshow: ev, meetingCreated };
        } else if (call.name === 'send_followup_email') {
          if (role !== 'SUPER_ADMIN' && role !== 'ADMIN') {
            resultData = { ok: false, error: 'Permiso denegado: se requiere SUPER_ADMIN o ADMIN.' };
          } else {
            const brevoKey = process.env.BREVO_API_KEY;
            const rawEmails = String(args.email || '').trim().toLowerCase();
            const emailList = rawEmails.split(/[,\s;]+/).map((e) => e.trim()).filter((e) => e.includes('@'));
            if (!brevoKey || emailList.length === 0) {
              resultData = { sent: false, error: !brevoKey ? 'BREVO_API_KEY no configurada' : 'Email requerido' };
            } else {
              const facts = await getCopperFactsSSOT();
              const presUrl = facts.company.presentationUrl || 'https://coppergiant.com/assets/corporate-presentation.pdf';
              const extraLink = args.includePresentationLink === true
                ? `<p>Access our latest Corporate Presentation (${facts.company.presentationInfo || 'Copper Giant Resources Corp.'}): <a href="${presUrl}">${presUrl}</a></p>`
                : '';

              const attachments: Array<{ name: string; content?: string; url?: string }> = [];
              if (args.attachSlackFiles !== false && Array.isArray(event.files) && event.files.length > 0) {
                for (const f of event.files.slice(0, 4)) {
                  if (!f?.url_private_download) continue;
                  const buf = await downloadSlackFile(f.url_private_download);
                  if (buf) {
                    attachments.push({
                      name: String(f.name || 'attachment.pdf'),
                      content: buf.toString('base64'),
                    });
                  }
                }
              }
              if (args.attachPresentationPdf === true) {
                attachments.push({
                  name: 'CopperGiant_Corporate_Presentation.pdf',
                  url: presUrl,
                });
              }

              const ccList = Array.isArray(args.cc)
                ? args.cc.map((e: any) => String(e).trim().toLowerCase()).filter(Boolean).map((email: string) => ({ email }))
                : [];
              const bccList = Array.isArray(args.bcc)
                ? args.bcc.map((e: any) => String(e).trim().toLowerCase()).filter(Boolean).map((email: string) => ({ email }))
                : [];

              const payload: any = {
                sender: { name: 'Copper Giant Resources Corp.', email: 'info@coppergiant.com' },
                to: emailList.map((email) => ({
                  email,
                  name: emailList.length === 1 && args.name ? String(args.name) : email.split('@')[0],
                })),
                subject: String(args.subject),
                htmlContent: `${String(args.bodyHtml)}${extraLink}<p>Best regards,<br/>Copper Giant Investor Relations</p>`,
              };
              if (ccList.length > 0) payload.cc = ccList;
              if (bccList.length > 0) payload.bcc = bccList;
              if (attachments.length > 0) payload.attachment = attachments;

              const veto = await checkRedLines(`${args.subject || ''}\n${args.bodyHtml || ''}`);
              if (veto.blocked) {
                await reportDeviationToZeus(`send_followup_email (${userInfo.name} -> ${emailList.join(', ')})`, veto.reasons.join(' | '));
                resultData = {
                  sent: false,
                  blockedByZeusVeto: true,
                  reasons: veto.reasons,
                };
              } else {
              const res = await fetch('https://api.brevo.com/v3/smtp/email', {
                method: 'POST',
                headers: { 'api-key': brevoKey, 'Content-Type': 'application/json', Accept: 'application/json' },
                body: JSON.stringify(payload),
              });
              const matched = emailList.length === 1 ? await prisma.contact.findFirst({ where: { email: emailList[0] } }) : null;
              if (matched && res.ok) {
                await prisma.timelineActivity.create({
                  data: {
                    contactId: matched.id,
                    type: 'EMAIL',
                    title: `Email: ${String(args.subject).slice(0, 80)}`,
                    description: `Enviado desde Slack por ${userInfo.name}${attachments.length ? ` (${attachments.length} adjunto(s))` : ''}${ccList.length ? ` | CC: ${ccList.map((x: any) => x.email).join(', ')}` : ''}.`,
                  },
                }).catch(() => {});
              }
              resultData = {
                sent: res.ok,
                status: res.status,
                to: emailList,
                cc: ccList.map((x: any) => x.email),
                attachmentsCount: attachments.length,
              };
              }
            }
          }
        } else if (call.name === 'inspect_live_url') {
          const targetUrl = String(args.url || 'https://coppergiant.com').trim();
          const t0 = Date.now();
          try {
            const r = await fetch(targetUrl, { headers: { 'User-Agent': 'CopperGiant-Argus/1.0' }, cache: 'no-store' });
            const ms = Date.now() - t0;
            const txt = await r.text().catch(() => '');
            resultData = { ok: r.ok, url: targetUrl, status: r.status, latencyMs: ms, contentLength: txt.length, preview: txt.slice(0, 400) };
          } catch (e: any) {
            resultData = { ok: false, url: targetUrl, latencyMs: Date.now() - t0, error: e?.message };
          }
        } else if (call.name === 'save_zeus_doctrine') {
          if (role !== 'SUPER_ADMIN' && role !== 'ADMIN') {
            resultData = { ok: false, error: 'Permiso denegado: solo Ian Harris o Carvajal (SUPER_ADMIN/ADMIN) pueden fijar doctrina.' };
          } else {
            resultData = await saveZeusDoctrine({
              title: String(args.title || 'Directriz Zeus'),
              rule: String(args.rule || ''),
              category: args.category ? String(args.category) : 'GENERAL',
              author: userInfo.name,
              expiresAtIso: args.expiresAtIso ? String(args.expiresAtIso) : undefined,
            });
          }
        } else if (call.name === 'archive_zeus_doctrine') {
          if (role !== 'SUPER_ADMIN' && role !== 'ADMIN') {
            resultData = { ok: false, error: 'Permiso denegado.' };
          } else {
            resultData = await archiveZeusDoctrine(String(args.idOrTitle || ''), userInfo.name);
          }
        } else if (call.name === 'list_zeus_doctrines') {
          const docs = await listZeusDoctrines(25);
          resultData = {
            count: docs.length,
            doctrines: docs.map((d) => ({
              id: d.id,
              title: d.originalName || d.name,
              category: d.aiCategory,
              rule: d.aiSummary,
              expired: d.expired,
              expiresOn: d.expiresOn,
            })),
          };
        } else if (call.name === 'review_agent_activity') {
          resultData = await reviewRecentAgentActivity(Number(args.hours || 24));
        } else if (call.name === 'audit_ecosystem_consistency') {
          resultData = await auditEcosystemConsistency();
        } else if (call.name === 'get_agent_alignment_score') {
          resultData = await computeAgentAlignmentScore(Number(args.days || 7));
        } else if (call.name === 'request_zeus_approval') {
          const posted = await postSlackMessage({
            channel: SLACK_CHANNELS.zeus(),
            text: `🔐 *Solicitud de Visto Bueno (Doble Llave Zeus)*\n• *Solicitado por:* ${userInfo.name}\n• *Acción:* ${String(args.actionSummary)}\n• *Impacto:* ${String(args.impact || 'Cambio operativo/producción')}\n\n_Ian / Carvajal: respondan "Aprobado" si autorizan ejecutar._\n_Intervención: ⚡ Zeus_`,
            username: 'Zeus · Dirección Estratégica',
            iconEmoji: ':zap:',
          });
          resultData = { requested: true, posted };
        } else if (call.name === 'generate_ceo_qa_simulator') {
          const [facts, docs] = await Promise.all([getCopperFactsSSOT(), listZeusDoctrines(15)]);
          resultData = {
            context: String(args.context || 'Roadshow / Entrevista Institucional'),
            ssotVersion: facts.version,
            mocoaIndicated: facts.mocoa.indicated,
            mocoaInferred: facts.mocoa.inferred,
            peaTimeline: facts.mocoa.peaTimeline,
            existingDoctrines: docs.filter((d) => !d.expired).map((d) => `${d.aiCategory}: ${d.aiSummary}`),
          };
        } else if (call.name === 'get_filtered_peer_radar') {
          const syms = ['CGNT.V', 'FIL.TO', 'NGEX.TO', 'SOLG.L', 'SLS.TO', 'HG=F'];
          const quotes = await Promise.all(
            syms.map(async (sym) => {
              try {
                const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=1d&range=2d`, {
                  headers: { 'User-Agent': 'Mozilla/5.0' },
                });
                const j = r.ok ? await r.json() : null;
                const m = j?.chart?.result?.[0]?.meta;
                const p = m?.regularMarketPrice;
                const prev = m?.chartPreviousClose || m?.previousClose;
                return {
                  symbol: sym,
                  price: p,
                  changePct: p && prev ? `${(((p - prev) / prev) * 100).toFixed(2)}%` : 'N/A',
                };
              } catch {
                return { symbol: sym, error: 'fetch_failed' };
              }
            })
          );
          resultData = { quotes };
        } else if (call.name === 'draft_as_ian_double') {
          const [facts, docs, contact] = await Promise.all([
            getCopperFactsSSOT(),
            listZeusDoctrines(20),
            prisma.contact.findFirst({
              where: {
                OR: [
                  { name: { contains: String(args.investorOrTopic || '') } },
                  { company: { contains: String(args.investorOrTopic || '') } },
                ],
              },
              select: { name: true, company: true, investorType: true, stage: true, notes: true },
            }),
          ]);
            resultData = {
            contact,
            ianVoiceRules: docs.filter((d) => !d.expired && ['IAN_VOICE', 'DECISION_RULE', 'RED_LINE'].includes(String(d.aiCategory))).map((d) => d.aiSummary),
            ssotMocoa: facts.mocoa,
            incomingMessage: String(args.incomingMessage || ''),
          };
        } else if (call.name === 'import_leads_from_slack_file') {
          let files = activeFiles;
          if ((!files || files.length === 0) && event.thread_ts) {
            files = await fetchSlackThreadFiles(event.channel, event.thread_ts);
          }
          const wanted = String(args.fileName || '').toLowerCase();
          const targetFile =
            files.find((f) => wanted && String(f.name || '').toLowerCase().includes(wanted)) ||
            files.find((f) => /\.(xlsx|xls|csv|ods)$/i.test(String(f.name || ''))) ||
            files[0];

          if (!targetFile?.url_private_download) {
            resultData = { ok: false, error: 'No encontré ningún archivo Excel/CSV en este mensaje ni en el hilo.' };
          } else {
            const buf = await downloadSlackFile(targetFile.url_private_download);
            const parsed = buf ? parseSpreadsheetBuffer(buf) : null;
            if (!parsed || parsed.rows.length === 0) {
              resultData = { ok: false, error: `No se pudieron leer filas en ${targetFile.name}.` };
            } else {
              const pickField = (row: Record<string, any>, patterns: RegExp[]): string => {
                for (const key of Object.keys(row)) {
                  if (patterns.some((re) => re.test(key.trim()))) {
                    const val = row[key];
                    if (val instanceof Date) return val.toISOString().slice(0, 10);
                    const s = String(val ?? '').trim();
                    if (s) return s;
                  }
                }
                return '';
              };

              let createdInCrm = 0;
              let updatedInCrm = 0;
              let syncedToGhl = 0;
              let syncedToBrevo = 0;
              let skipped = 0;
              const sampleNames: string[] = [];
              const defaultStage = String(args.defaultStage || 'Prospecting');
              const defaultSource = String(args.defaultSource || `Slack Import (${targetFile.name})`);

              for (const row of parsed.rows.slice(0, 200)) {
                const email = pickField(row, [/^e-?mail$/i, /correo/i]).toLowerCase();
                const firstName = pickField(row, [/^first\s*name$/i, /^nombre$/i]);
                const lastName = pickField(row, [/^last\s*name$/i, /^apellido/i]);
                const fullNameRaw = pickField(row, [/^full\s*name$/i, /^name$/i, /^contacto$/i]);
                const name = fullNameRaw || [firstName, lastName].filter(Boolean).join(' ').trim() || (email ? email.split('@')[0] : '');

                if (!email && !name) {
                  skipped++;
                  continue;
                }

                const company = pickField(row, [/company/i, /empresa/i, /fund/i, /fondo/i]);
                const phone = pickField(row, [/phone/i, /tel[eé]fono/i, /whatsapp/i, /cel/i]);
                const title = pickField(row, [/title/i, /cargo/i, /role/i]);
                const investorType = pickField(row, [/investor\s*type/i, /tipo/i]) || 'Lead Web / Newsletter';
                const dateSubmitted = pickField(row, [/date/i, /fecha/i, /submitted/i]);
                const engagement = pickField(row, [/engagement/i, /score/i, /interes/i, /notes/i, /notas/i]);
                const location = pickField(row, [/location/i, /city/i, /country/i, /pa[ií]s/i, /ciudad/i]);

                const noteParts = [
                  dateSubmitted ? `Fecha: ${dateSubmitted}` : '',
                  engagement ? `Engagement: ${engagement}` : '',
                  `Archivo: ${targetFile.name}`,
                ].filter(Boolean).join(' | ');

                const existing = email
                  ? await prisma.contact.findFirst({ where: { email } })
                  : await prisma.contact.findFirst({ where: { name } });

                let contactId = '';
                if (existing) {
                  await prisma.contact.update({
                    where: { id: existing.id },
                    data: {
                      name: existing.name || name,
                      ...(company && !existing.company ? { company } : {}),
                      ...(phone && !existing.phone ? { phone } : {}),
                      ...(title && !existing.title ? { title } : {}),
                      ...(location && !existing.location ? { location } : {}),
                      notes: existing.notes ? `${existing.notes}\n${noteParts}` : noteParts,
                    },
                  });
                  contactId = existing.id;
                  updatedInCrm++;
                } else {
                  const created = await prisma.contact.create({
                    data: {
                      tenantId: COPPER_GIANT_TENANT_ID,
                      name,
                      email: email || null,
                      phone: phone || null,
                      company: company || null,
                      title: title || null,
                      location: location || null,
                      investorType,
                      stage: defaultStage,
                      source: defaultSource,
                      notes: noteParts,
                    },
                  });
                  contactId = created.id;
                  createdInCrm++;
                }

                await prisma.timelineActivity.create({
                  data: {
                    contactId,
                    type: 'NOTE',
                    title: 'Importación Ecosistema (Slack)',
                    description: `${noteParts} — Subido por ${userInfo.name}`,
                  },
                }).catch(() => {});

                const ghlRes = await upsertContactToGhl({
                  name,
                  email: email || undefined,
                  phone: phone || undefined,
                  company: company || undefined,
                  title: title || undefined,
                  location: location || undefined,
                  investorType,
                  source: defaultSource,
                  tags: 'Slack Import',
                }).catch(() => ({ success: false }));
                if (ghlRes?.success) syncedToGhl++;

                if (email) {
                  const brevoRes = await syncContactToBrevo({
                    name,
                    email,
                    company: company || undefined,
                    title: title || undefined,
                    source: defaultSource,
                    phone: phone || undefined,
                  }).catch(() => ({ success: false }));
                  if (brevoRes?.success) syncedToBrevo++;
                }

                if (sampleNames.length < 8) sampleNames.push(`${name}${email ? ` (${email})` : ''}`);
              }

              await auditSlackAction('SLACK_BATCH_LEADS_IMPORT', `[${userInfo.name}] ${targetFile.name}: +${createdInCrm} nuevos, ${updatedInCrm} actualizados, ${syncedToGhl} GHL, ${syncedToBrevo} Brevo`, {
                fileName: targetFile.name,
                totalRows: parsed.totalRows,
                createdInCrm,
                updatedInCrm,
                syncedToGhl,
                syncedToBrevo,
              });

              resultData = {
                ok: true,
                fileName: targetFile.name,
                totalRows: parsed.totalRows,
                createdInCrm,
                updatedInCrm,
                syncedToGhl,
                syncedToBrevo,
                skipped,
                sampleNames,
              };
            }
          }
        } else if (call.name === 'list_contacts_by_platform') {
          const platform = String(args.platform || 'all').toLowerCase();
          const isOldest = String(args.order || 'newest').toLowerCase() === 'oldest';
          const limit = Math.min(20, Math.max(1, Number(args.limit || 5)));
          const out: Record<string, any> = { order: isOldest ? 'oldest' : 'newest', limit };

          if (platform === 'all' || platform === 'crm') {
            const crmContacts = await prisma.contact.findMany({
              orderBy: { createdAt: isOldest ? 'asc' : 'desc' },
              take: limit,
              select: { id: true, name: true, email: true, phone: true, company: true, source: true, stage: true, createdAt: true },
            });
            out.crm = crmContacts;
          }

          if (platform === 'all' || platform === 'brevo') {
            if (!process.env.BREVO_API_KEY) {
              out.brevo = { error: 'BREVO_API_KEY no configurada' };
            } else {
              const bRes = await fetch(`https://api.brevo.com/v3/contacts?limit=${limit}&sort=${isOldest ? 'asc' : 'desc'}`, {
                headers: { 'api-key': process.env.BREVO_API_KEY, Accept: 'application/json' },
              }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
              out.brevo = (bRes?.contacts || []).map((c: any) => ({
                id: c.id,
                name: [c.attributes?.FIRSTNAME, c.attributes?.LASTNAME].filter(Boolean).join(' ').trim() || c.email,
                email: c.email,
                company: c.attributes?.COMPANY || null,
                createdAt: c.createdAt,
              }));
            }
          }

          if (platform === 'all' || platform === 'ghl') {
            try {
              const { locationId } = getGhlConfig();
              const gRes = await ghlFetch(`/contacts/?locationId=${locationId}&limit=100`).catch(() => null);
              const rawList: any[] = gRes?.body?.contacts || [];
              const sorted = [...rawList].sort((a, b) => {
                const ta = new Date(a.dateAdded || 0).getTime();
                const tb = new Date(b.dateAdded || 0).getTime();
                return isOldest ? ta - tb : tb - ta;
              });
              out.ghl = {
                note: rawList.length === 100 ? 'Muestra de hasta 100 contactos devueltos por GHL API' : undefined,
                contacts: sorted.slice(0, limit).map((c: any) => ({
                  id: c.id,
                  name: c.contactName || [c.firstName, c.lastName].filter(Boolean).join(' ').trim() || c.email || 'Sin nombre',
                  email: c.email || null,
                  phone: c.phone || null,
                  company: c.companyName || null,
                  dateAdded: c.dateAdded || null,
                })),
              };
            } catch (e: any) {
              out.ghl = { error: e?.message || 'Error consultando GHL' };
            }
          }

          resultData = out;
        } else if (call.name === 'cross_check_contact_ecosystem') {
          resultData = await crossCheckContactEcosystem(String(args.query || ''));
        } else if (call.name === 'sync_brevo_bounces') {
          resultData = await syncBrevoBouncesToCrm();
        } else if (call.name === 'batch_send_email') {
          if (role !== 'SUPER_ADMIN' && role !== 'ADMIN') {
            resultData = { ok: false, error: 'Permiso denegado: se requiere SUPER_ADMIN o ADMIN.' };
          } else {
            resultData = await batchSendEmailWithSafety({
              emails: Array.isArray(args.emails) ? args.emails : undefined,
              stageFilter: args.stageFilter ? String(args.stageFilter) : undefined,
              subject: String(args.subject || ''),
              bodyHtml: String(args.bodyHtml || ''),
              confirmed: Boolean(args.confirmed),
              authorName: userInfo.name,
            });
          }
        } else if (call.name === 'undo_last_crm_batch') {
          if (role !== 'SUPER_ADMIN' && role !== 'ADMIN') {
            resultData = { ok: false, error: 'Permiso denegado.' };
          } else {
            resultData = await undoLastCrmBatchAction(userInfo.name);
          }
        } else if (call.name === 'check_market_volume_anomalies') {
          resultData = { anomalies: await checkMarketVolumeAnomalies() };
        } else if (call.name === 'search_external_mentions') {
          resultData = await searchExternalMentions();
        } else if (call.name === 'get_agent_usage_stats') {
          resultData = await getAgentUsageStats(Number(args.days || 7));
        } else if (call.name === 'generate_or_edit_image') {
          let inputBuf: Buffer | undefined;
          let inputMime: string | undefined;
          const imgFile = activeFiles.find((f) => String(f.mimetype || '').startsWith('image/') || /\.(png|jpg|jpeg|webp)$/i.test(String(f.name || '')));
          if ((args.useAttachedImage !== false) && imgFile?.url_private_download) {
            const dl = await downloadSlackFile(imgFile.url_private_download);
            if (dl) {
              inputBuf = dl;
              inputMime = String(imgFile.mimetype || 'image/png');
            }
          }
          resultData = await generateOrEditImageNanoBanana({
            prompt: String(args.prompt || ''),
            inputImageBuffer: inputBuf,
            inputMimeType: inputMime,
            applyBrandStyle: args.applyBrandStyle !== false,
            includeLogo: Boolean(args.includeLogo),
            formatPreset: args.formatPreset ? String(args.formatPreset) : undefined,
            referenceName: args.referenceName ? String(args.referenceName) : undefined,
            variantsCount: args.variantsCount ? Number(args.variantsCount) : 1,
            channel: event.channel,
            threadTs,
            requester: userInfo.name,
          });
        } else if (call.name === 'generate_video_veo') {
          let inputBuf: Buffer | undefined;
          let inputMime: string | undefined;
          const imgFile = activeFiles.find((f) => String(f.mimetype || '').startsWith('image/') || /\.(png|jpg|jpeg|webp)$/i.test(String(f.name || '')));
          if (args.useAttachedImage && imgFile?.url_private_download) {
            const dl = await downloadSlackFile(imgFile.url_private_download);
            if (dl) {
              inputBuf = dl;
              inputMime = String(imgFile.mimetype || 'image/png');
            }
          }
          resultData = await generateVideoWithVeo({
            prompt: String(args.prompt || ''),
            inputImageBuffer: inputBuf,
            inputMimeType: inputMime,
            aspectRatio: args.aspectRatio ? String(args.aspectRatio) : '16:9',
            applyBrandStyle: args.applyBrandStyle !== false,
            channel: event.channel,
            threadTs,
            requester: userInfo.name,
          });
        } else if (call.name === 'get_brand_kit') {
          const customRules = await getBrandKitCustomRules();
          if (args.uploadLogoExample) {
            try {
              const lr = await fetch(COPPER_GIANT_BRAND_KIT.logos.iconPng);
              if (lr.ok) {
                const lbuf = Buffer.from(await lr.arrayBuffer());
                await uploadSlackFile({
                  channel: event.channel,
                  threadTs,
                  filename: 'CopperGiant_Brand_Icon.png',
                  contentBuffer: lbuf,
                  title: 'Copper Giant Brand Icon',
                  initialComment: '🎨 Emblema oficial de Copper Giant (Brand Kit).',
                });
              }
            } catch {}
          }
          resultData = { ...COPPER_GIANT_BRAND_KIT, formatPresets: Object.keys(FORMAT_PRESETS), customRules };
        } else if (call.name === 'save_brand_kit_rule') {
          resultData = await saveBrandKitRule(
            String(args.title || 'Regla de Marca'),
            String(args.rule || ''),
            String(args.ruleType || '').toUpperCase() === 'NEGATIVE' ? 'NEGATIVE' : 'STYLE'
          );
        } else if (call.name === 'save_brand_kit_asset') {
          const imgFile = activeFiles.find((f) => String(f.mimetype || '').startsWith('image/') || /\.(png|jpg|jpeg|webp)$/i.test(String(f.name || '')));
          if (!imgFile?.url_private_download) {
            resultData = { ok: false, error: 'No encontré ninguna imagen adjunta en este mensaje o hilo para guardar.' };
          } else {
            const dl = await downloadSlackFile(imgFile.url_private_download);
            if (!dl) {
              resultData = { ok: false, error: 'Error descargando imagen de Slack.' };
            } else {
              resultData = await saveBrandKitVisualAsset({
                name: String(args.name || imgFile.name || 'Referencia Visual'),
                description: String(args.description || args.name || 'Referencia visual de marca'),
                buffer: dl,
                mimeType: String(imgFile.mimetype || 'image/png'),
              });
            }
          }
        }

        if (resultData?.id && (call.name === 'create_brevo_mailing_campaign' || call.name === 'schedule_or_update_brevo_campaign')) {
          updateSlackThreadContext(event.channel, threadTs, { activeCampaignId: Number(resultData.id) });
        }
        if (args?.query && (call.name === 'search_contacts' || call.name === 'search_ghl_live')) {
          updateSlackThreadContext(event.channel, threadTs, { activeContact: String(args.query) });
        }

        toolResponses.push(`Resultado (${call.name}):\n${JSON.stringify(resultData)}`);
      }
      response = await sendWithAiFallback(toolResponses.join('\n\n'));
    }

    const finalSummaryText = response.response.text()?.trim() || '';
    recordTurnToHybridMemory({
      channel: event.channel,
      threadTs,
      slackUserId: event.user,
      userName: userInfo.name,
      userText: rawText || defaultFilePrompt,
      assistantText: finalSummaryText || 'Listo.',
      alsoFeedIanPeer: isMioChannel,
      threadPatch: {
        activeFiles: activeFiles.map((f) => String(f.name || f.title || '')).filter(Boolean),
        recentTools: calledTools,
        lastSummary: finalSummaryText.slice(0, 180),
      },
    }).catch(() => {});

    const { primary, summary } = resolveInterveningAgents(rawText, calledTools, isZeusChannel, isApolloChannel);
    let rawReplyText = response.response.text()?.trim() || '';
    if (!rawReplyText && calledTools.length > 0) {
      const summaryRes = await sendWithAiFallback('Resume brevemente en español y formato Slack el resultado exacto de las herramientas que acabas de ejecutar.').catch(() => null);
      rawReplyText = summaryRes?.response?.text()?.trim() || '';
    }
    const bodyText = formatForSlackMrkdwn(rawReplyText || 'Listo.');
    const replyText = `${bodyText}\n\n_Intervención: ${summary}_`;
    if (progressMsgTs) {
      const upd = await updateSlackMessage({ channel: event.channel, ts: progressMsgTs, text: replyText });
      if (!upd.ok) {
        await postSlackMessage({
          channel: event.channel,
          threadTs,
          text: replyText,
          username: primary.name,
          iconEmoji: primary.iconEmoji,
        });
      }
    } else {
      await postSlackMessage({
        channel: event.channel,
        threadTs,
        text: replyText,
        username: primary.name,
        iconEmoji: primary.iconEmoji,
      });
    }
    if (processingReactionAdded) {
      await removeSlackReaction({ channel: event.channel, timestamp: event.ts, name: 'hourglass_flowing_sand' }).catch(() => {});
      await addSlackReaction({ channel: event.channel, timestamp: event.ts, name: 'white_check_mark' }).catch(() => {});
    }
  } catch (err: any) {
    console.error('[Slack Copilot] Error:', err?.message);
    if (processingReactionAdded) {
      await removeSlackReaction({ channel: event.channel, timestamp: event.ts, name: 'hourglass_flowing_sand' }).catch(() => {});
      await addSlackReaction({ channel: event.channel, timestamp: event.ts, name: 'warning' }).catch(() => {});
    }
    const friendlyErr = /503|429|unavailable|high demand|overloaded/i.test(String(err?.message || ''))
      ? '⏳ El motor de IA está con un pico de demanda temporal. Por favor reintenta en unos segundos.'
      : `⚠️ No pude completar la solicitud en este momento (${String(err?.message || 'error interno').replace(/https?:\/\/\S+/g, '').slice(0, 120)}).`;
    if (progressMsgTs) {
      await updateSlackMessage({ channel: event.channel, ts: progressMsgTs, text: friendlyErr }).catch(() =>
        postSlackMessage({ channel: event.channel, threadTs, text: friendlyErr })
      );
    } else {
      await postSlackMessage({ channel: event.channel, threadTs, text: friendlyErr });
    }
  }
}

const onboardingInFlight = new Set<string>();

export async function handleSlackMemberOnboarding(userId: string) {
  const uid = String(userId || '').trim();
  if (!uid || uid === 'USLACKBOT') return { skipped: true };
  if (onboardingInFlight.has(uid)) return { inFlight: true };
  onboardingInFlight.add(uid);

  try {
    const already = await prisma.systemAuditLog.findFirst({
      where: { action: 'SLACK_MEMBER_ONBOARDED', metadata: { contains: uid } },
    });
    if (already) return { alreadyOnboarded: true };

    const token = process.env.SLACK_BOT_TOKEN;
    if (!token) return { error: 'No SLACK_BOT_TOKEN' };

    const infoRes = await fetch(`https://slack.com/api/users.info?user=${encodeURIComponent(uid)}`, {
      headers: { Authorization: `Bearer ${token}` },
    }).then((r) => r.json()).catch(() => null);

    const user = infoRes?.user;
    if (!user || user.is_bot || user.deleted || user.is_invited_user) {
      return { waitingAcceptance: true };
    }

    const rawName = String(user.profile?.first_name || user.real_name || user.name || 'equipo').trim();
    const displayName = rawName.toLowerCase().includes('sbarrios')
      ? 'Sara'
      : rawName.toLowerCase() === 'harris'
        ? 'Ian'
        : rawName;
    const emailLower = String(user.profile?.email || '').toLowerCase();
    const isIan = /\bian\b/i.test(rawName) || /harris@coppergiant\.co|ian@coppergiant\.com/i.test(emailLower);

    // Persist lock record immediately before posting so concurrent retries cannot duplicate
    await prisma.systemAuditLog.create({
      data: {
        tenantId: COPPER_GIANT_TENANT_ID,
        action: 'SLACK_MEMBER_ONBOARDED',
        description: `Bienvenida automática enviada a ${displayName} (${uid})`,
        metadata: JSON.stringify({ userId: uid }),
      },
    }).catch(() => {});

    const openRes = await fetch('https://slack.com/api/conversations.open', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ users: uid }),
    }).then((r) => r.json()).catch(() => null);
    const dmChannel = openRes?.channel?.id || uid;

    const welcomeDm = isIan
      ? `⚡ *Welcome to Copper Giant Olimpo, Ian!* (CEO Command Center)\n\nI am *Zeus*, your strategic double and oversight lead across all Olimpo agents — connected live to our *CRM, GoHighLevel, Brevo, Honcho Memory, coppergiant.com, and TSXV: CGNT market data*.\n\n*My Core Mission:*\n• *Learn & Enforce Your Doctrine:* Protect your red lines (zero roadshow-spend optics when stock is down, strict CGNT/Mocoa relevance filter, NI 43-101 compliance, and _Show, Don't Hype_ tone) across every email, post, and agent output.\n• *Sync with MIO:* Ingest your \`.md\` briefs, voice notes, and decisions so every agent thinks and writes with your clarity.\n• *Proactive Oversight:* Audit agent activity, flag deviations in real time, and verify live production deployments.\n\n*High-Precision Channel Guide:*\n• *#zeus-ian-doctrina* (Private: Ian + Carvajal + Zeus) — Drop MIO \`.md\` files, voice notes, or rules (e.g. _"Zeus, save this red line..."_, _"Simulate investor Q&A on Colombia risk"_).\n• *#olimpo-equipo* — Executive queries, market vs. peers (_"CGNT vs peers today"_), investor briefs (_"Brief on [Name/Fund]"_), or cross-checks.\n• *#minutas-y-audios* — Upload any meeting recording or 10s voice sample (_"Register my voice as Ian Harris, CEO"_) for speaker-attributed minutes & CRM tasks.\n• *#ir-releases-y-deck* & *#seo-radar* — Review ` + "`coppergiant.com`" + ` & press releases (live web edits require explicit confirmation).\n• *#mailing-blast-brevo* — Drop an HTML newsletter for official header/footer wrapping & Brevo scheduling.\n• *#roadshows-y-agenda* — Roadshows, calendar & investor follow-ups.\n\n💡 *Quick test in #zeus-ian-doctrina:* _"Zeus, summarize our active doctrines and ask me 3 strategic questions for this week."_\n\n_Intervención: ⚡ Zeus_`
      : `✨ *¡Bienvenida a Copper Giant Slack, ${displayName}!* 👋\n\nSoy *Olimpo*, tu copiloto ejecutivo conectado en tiempo real al *CRM*, *GoHighLevel*, *Brevo*, *Google Calendar*, \`coppergiant.com\` y mercado bursátil (*TSXV: CGNT*).\n\nAquí tienes cómo empezar a experimentar desde ya:\n\n• *#olimpo-equipo* (tu centro principal — escribe directo sin mencionar a nadie):\n  - Pedir resúmenes y briefs: _"Dame un brief de [Nombre o Fondo]"_ o _"Resumen del CRM y GHL"_\n  - Gestionar tareas y notas: _"Crea una tarea para mañana..."_ o _"Agrega una nota a [Contacto]..."_\n  - Subir archivos sin texto: sube una *foto de tarjeta de presentación* (la registra sola), una *nota de voz* (la transcribe y arma minuta + tarea), o un *PDF / .md* (lo lee y resume).\n• *#crm-leads* y *#directorio-ir*:\n  - Buscar inversores, detectar duplicados o exportar listas en CSV (*"Exporta contactos en Due Diligence a CSV"*).\n• *#roadshows-y-agenda*:\n  - Organizar reuniones de eventos/roadshows, minutas y seguimiento.\n• *#seo-radar* e *#ir-releases-y-deck*:\n  - Consultar el pulso web de \`coppergiant.com\`, News Releases y Presentación Corporativa.\n• *#musica-y-vibe*:\n  - Pide cualquier canción o sintoniza nuestras *Emisoras 24/7* (*Deep Focus*, *Buena Vibra*, *Afrobeat Vibes*, *Latin Music*) escribiendo directo en el canal.\n\n💡 *Prueba rápida ahora mismo:* escríbeme aquí por DM o en *#olimpo-equipo*: _"Hola Olimpo, ¿qué tareas o reuniones tenemos pendientes hoy?"_\n\n_Intervención: 🪽 Hermes + 🏛️ Metis_`;

    const postedDm = await postSlackMessage({
      channel: dmChannel,
      text: welcomeDm,
      username: isIan ? 'Zeus · Dirección Estratégica' : 'Olimpo · Copiloto Copper Giant',
      iconEmoji: isIan ? ':zap:' : ':sparkles:',
    });

    await postSlackMessage({
      channel: SLACK_CHANNELS.team(),
      text: `🎉 *¡${displayName} ya se sumó a Copper Giant Slack!* Ya le envié por DM su guía rápida para experimentar con los agentes, CRM, archivos y música.\n_Intervención: 🪽 Hermes_`,
      username: 'Hermes · Orquestador & Tareas',
      iconEmoji: ':sparkles:',
    }).catch(() => {});

    return { ok: true, userId: uid, displayName, dmOk: postedDm.ok };
  } finally {
    onboardingInFlight.delete(uid);
  }
}
