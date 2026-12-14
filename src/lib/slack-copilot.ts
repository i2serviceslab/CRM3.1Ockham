import { GoogleGenerativeAI, SchemaType } from '@google/generative-ai';
import { jsPDF } from 'jspdf';
import { prisma } from '@/lib/prisma';
import { COPPER_GIANT_TENANT_ID } from '@/lib/auth';
import { parseCardImage } from '@/lib/card-ocr';
import { getCopperFactsPromptBlock } from '@/lib/copper-facts';
import { getGhlEcosystemSummary, syncContactToBrevo, upsertContactToGhl } from '@/lib/ghl';
import {
  addSlackReaction,
  downloadSlackFile,
  fetchSlackMessage,
  getSlackUserInfo,
  notifySlackLeads,
  postSlackMessage,
  SLACK_CHANNELS,
  uploadSlackFile,
} from '@/lib/slack-client';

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

/** Handles 📌 / 🧠 reactions in Slack to save team rules/doctrine into CRM memory */
export async function handleSlackReaction(event: {
  reaction?: string;
  user?: string;
  item?: { type?: string; channel?: string; ts?: string };
}) {
  const reaction = String(event.reaction || '');
  if (!['pushpin', 'brain'].includes(reaction)) return;
  if (event.item?.type !== 'message' || !event.item.channel || !event.item.ts) return;

  const [msg, userInfo] = await Promise.all([
    fetchSlackMessage(event.item.channel, event.item.ts),
    getSlackUserInfo(event.user),
  ]);
  if (!msg?.text) return;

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
  { keys: ['focus', 'concentracion', 'concentración', 'estudio', 'deep', 'deep focus'], label: '🧠 Modo Deep Focus — Ambient & Work 24/7', url: 'https://www.youtube.com/watch?v=4oStw0r33so' },
  { keys: ['chill', 'relax', 'lofi', 'tranquilo', 'cafe', 'café'], label: '☕ Modo Chill — Lofi Hip Hop 24/7', url: 'https://www.youtube.com/watch?v=jfKfPfyJRdk' },
  { keys: ['energia', 'energía', 'activo', 'productivo', 'synthwave', 'coding'], label: '⚡ Modo Energía — Synthwave & Beats 24/7', url: 'https://www.youtube.com/watch?v=4xDzrJKXOOY' },
  { keys: ['ejecutivo', 'elegante', 'jazz', 'lounge', 'reunion', 'reunión'], label: '🎩 Modo Ejecutivo — Jazz & Lounge 24/7', url: 'https://www.youtube.com/watch?v=fEvM-OUbaKs' },
  { keys: ['motivacion', 'motivación', 'viernes', 'rock', 'power', 'arriba'], label: '🔥 Modo Motivación — Classic Rock & Power', url: 'https://www.youtube.com/watch?v=1tB6K4gK8vE' },
  { keys: ['calma', 'estres', 'estrés', 'piano', 'paz', 'suave'], label: '🌊 Modo Calma — Piano & Anti-Estrés', url: 'https://www.youtube.com/watch?v=lTRiuFIWV54' },
  { keys: ['flow', 'nocturno', 'house', 'electronica', 'electrónica'], label: '🚀 Modo Flow — Deep House & Electronic 24/7', url: 'https://www.youtube.com/watch?v=36YnV9STBqc' },
  { keys: ['positivo', 'feliz', 'alegre', 'mañana', 'buena vibra', 'vibra'], label: '☀️ Modo Buena Vibra — Chillhop & Morning Beats', url: 'https://www.youtube.com/watch?v=DWcJFNfaw9c' },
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

export async function handleSlackMessageEvent(event: {
  channel: string;
  channel_type?: string;
  user?: string;
  text?: string;
  ts: string;
  thread_ts?: string;
  files?: any[];
  type?: string;
}) {
  const isMention = event.type === 'app_mention';
  const isDirectMsg = event.type === 'message' && event.channel_type === 'im';
  const isTeamChannel = String(event.channel || '') === SLACK_CHANNELS.team();
  const isMusicChannel = String(event.channel || '') === SLACK_CHANNELS.music();
  const threadTs = event.thread_ts || event.ts;

  const userInfo = await getSlackUserInfo(event.user);
  const role = await resolveCrmRole(userInfo);
  const rawText = String(event.text || '').replace(/<@[A-Z0-9]+>/g, '').trim();

  // 0. DJ Olimpo in #musica-y-vibe: any text message (that is not a pasted URL) is treated as a song/station request
  if (isMusicChannel && rawText && !/https?:\/\/(www\.)?(youtube\.com|youtu\.be|open\.spotify\.com)/i.test(rawText)) {
    await handleSlackDjRequest(rawText, event.channel, userInfo.name);
    return;
  }

  // 1. Handle attached business cards or audio voice notes
  if (Array.isArray(event.files) && event.files.length > 0 && (isMention || isDirectMsg || isTeamChannel)) {
    const handled = await handleSlackFiles(event.files, event.channel, threadTs, userInfo.name, rawText);
    if (handled && !rawText) return;
  }

  if (!rawText) return;
  if (!isMention && !isDirectMsg && !isTeamChannel) return;

  await auditSlackAction('SLACK_QUERY', `[${userInfo.name} (${role})] ${rawText.slice(0, 200)}`, {
    channel: event.channel,
    user: event.user,
    role,
  });

  if (!genAI) {
    await postSlackMessage({ channel: event.channel, threadTs, text: '⚠️ GEMINI_API_KEY no configurada.' });
    return;
  }

  const factsBlock = await getCopperFactsPromptBlock();
  const model = genAI.getGenerativeModel({
    model: 'gemini-2.5-flash',
    tools: [
      {
        functionDeclarations: [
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
        ],
      },
    ],
  });

  const systemPrompt = `Eres Olimpo, el copiloto ejecutivo de Copper Giant Resources Corp. (TSXV: CGNT | OTCQX: CGNRF) en Slack.
Usuario actual: ${userInfo.name} (Rol CRM: ${role}).
${factsBlock}

REGLAS:
1. Usa SIEMPRE las herramientas disponibles para consultar o modificar datos reales; nunca inventes cifras ni contactos.
2. Si te piden un "brief" de alguien, llama a \`search_contacts\` y entrega un resumen ejecutivo pre-reunión.
3. Si te piden redactar un follow-up, consulta \`search_contacts\` primero para personalizarlo con su etapa y notas reales.
4. Si te piden registrar o actualizar un contacto, usa \`create_or_update_contact\` (sincroniza CRM + GHL + Brevo).
5. Si te piden reporte PDF, usa \`generate_ir_pdf_report\`.
6. Responde de forma concisa y estructurada con formato Slack (*negritas*, viñetas).`;

  try {
    const chat = model.startChat({
      history: [{ role: 'user', parts: [{ text: systemPrompt }] }],
    });
    let response = await chat.sendMessage(rawText);

    for (let i = 0; i < 4; i++) {
      const calls = response.response.functionCalls();
      if (!calls || calls.length === 0) break;

      const toolResponses: any[] = [];
      for (const call of calls) {
        const args = (call.args || {}) as any;
        let resultData: any = {};

        if (call.name === 'search_contacts') {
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
                  investorType: args.investorType || 'HNW investor',
                  stage: args.stage || 'Interested - early',
                  source: 'Slack Olimpo',
                  notes: args.notes || null,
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
        }

        toolResponses.push({
          functionResponse: { name: call.name, response: resultData },
        });
      }
      response = await chat.sendMessage(toolResponses);
    }

    const replyText = response.response.text()?.trim() || 'Listo.';
    await postSlackMessage({ channel: event.channel, threadTs, text: replyText });
  } catch (err: any) {
    console.error('[Slack Copilot] Error:', err?.message);
    await postSlackMessage({ channel: event.channel, threadTs, text: `⚠️ Error procesando solicitud: ${err?.message}` });
  }
}
