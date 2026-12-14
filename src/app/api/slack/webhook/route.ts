import { NextResponse } from 'next/server';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { prisma } from '@/lib/prisma';
import { getCopperFactsPromptBlock } from '@/lib/copper-facts';
import { getSlackUserName, postSlackMessage } from '@/lib/slack-client';
import { enqueueWhatsAppMessage } from '@/lib/whatsapp-queue';

const processedEvents = new Set<string>();

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}));

    // 1. Slack Events API URL Verification Challenge
    if (body?.type === 'url_verification' && body?.challenge) {
      return NextResponse.json({ challenge: body.challenge });
    }

    // 2. Event Callback (mentions, DMs, or channel messages/tasks)
    if (body?.type === 'event_callback' && body?.event) {
      const event = body.event;
      const eventId = String(body.event_id || event.client_msg_id || event.ts || '');

      if (event.bot_id || event.subtype === 'bot_message') {
        return NextResponse.json({ ok: true });
      }
      if (eventId && processedEvents.has(eventId)) {
        return NextResponse.json({ ok: true });
      }
      if (eventId) {
        processedEvents.add(eventId);
        if (processedEvents.size > 500) {
          const first = processedEvents.values().next().value;
          if (first) processedEvents.delete(first);
        }
      }

      const isMention = event.type === 'app_mention';
      const isDirectMsg = event.type === 'message' && event.channel_type === 'im';
      const isChannelMsg = event.type === 'message' && (event.channel_type === 'channel' || event.channel_type === 'group');
      if (!isMention && !isDirectMsg && !isChannelMsg) {
        return NextResponse.json({ ok: true });
      }

      const rawText = String(event.text || '').replace(/<@[A-Z0-9]+>/g, '').trim();
      if (!rawText) {
        return NextResponse.json({ ok: true });
      }

      const teamChannelId = process.env.SLACK_TEAM_CHANNEL_ID || 'C0CSDUR2RB4';
      const isTeamChannel = String(event.channel || '') === teamChannelId;
      const shouldReplyInSlack = isMention || isDirectMsg || isTeamChannel;

      setImmediate(async () => {
        try {
          const searchTerms = rawText
            .replace(/[^\w\s@.-]/g, ' ')
            .split(/\s+/)
            .filter((w) => w.length >= 3 && !['que', 'para', 'con', 'los', 'las', 'del', 'una', 'por', 'como', 'olimpo', 'hola', 'crm', 'resumen', 'contactos', 'tareas'].includes(w.toLowerCase()))
            .slice(0, 3);

          const [senderName, factsBlock, contactCount, dealCount, pendingTasks, matchedContacts] = await Promise.all([
            getSlackUserName(event.user),
            getCopperFactsPromptBlock(),
            prisma.contact.count(),
            prisma.deal.count(),
            prisma.task.findMany({
              where: { status: { not: 'COMPLETED' } },
              orderBy: { dueDate: 'asc' },
              take: 5,
              select: { title: true, priority: true, dueDate: true },
            }),
            searchTerms.length > 0
              ? prisma.contact.findMany({
                  where: {
                    OR: searchTerms.flatMap((t) => [
                      { name: { contains: t } },
                      { company: { contains: t } },
                      { email: { contains: t } },
                    ]),
                  },
                  take: 8,
                  select: { name: true, company: true, email: true, phone: true, stage: true, investorType: true, leadScore: true },
                })
              : Promise.resolve([]),
          ]);

          let isTaskOrRequest = isMention || isDirectMsg;
          let taskTitle = rawText.slice(0, 140);
          let solutionDraft = `Recibido mensaje de ${senderName}: "${rawText}".\n• Contactos en CRM: ${contactCount} | Deals: ${dealCount}`;

          const geminiKey = process.env.GEMINI_API_KEY;
          let learnedSummary = '';
          if (geminiKey) {
            const genAI = new GoogleGenerativeAI(geminiKey);
            const model = genAI.getGenerativeModel({ model: 'gemini-2.5-flash' });
            const prompt = `Eres Olimpo, el copiloto ejecutivo en Slack del equipo de Copper Giant Resources Corp. (TSXV: CGNT | OTCQX: CGNRF).
Responde en Slack al mensaje enviado por "${senderName}":
"${rawText}"

Datos en vivo del CRM:
- Total contactos/inversores: ${contactCount}
- Total deals/oportunidades: ${dealCount}
- Tareas pendientes (${pendingTasks.length}): ${pendingTasks.map((t) => `[${t.priority}] ${t.title}`).join(' | ') || 'Ninguna'}
- Contactos encontrados para la búsqueda (${matchedContacts.length}): ${matchedContacts.map((c) => `${c.name} (${c.company || 'Sin empresa'}, ${c.investorType || 'N/A'}, etapa: ${c.stage}, score: ${c.leadScore}, email: ${c.email || 'N/A'})`).join(' | ') || 'Ninguno'}

${factsBlock}

Devuelve SOLO JSON válido con esta estructura exacta:
{
  "hasMethodOrKnowledge": true/false,
  "learnedSummary": "resumen conciso si aporta una regla, proceso o dato (vacío si no aplica)",
  "isTaskOrNeedsNelson": true/false,
  "taskTitle": "título corto y accionable si piden crear una tarea o seguimiento (máx 100 chars)",
  "solutionAndReply": "respuesta directa, clara y útil en formato Slack para el equipo (usa viñetas *texto* si ayuda)"
}`;
            const result = await model.generateContent(prompt);
            const txt = result.response.text() || '';
            const jsonMatch = txt.match(/\{[\s\S]*\}/);
            if (jsonMatch) {
              try {
                const parsed = JSON.parse(jsonMatch[0]);
                if (typeof parsed.isTaskOrNeedsNelson === 'boolean') {
                  isTaskOrRequest = parsed.isTaskOrNeedsNelson;
                }
                if (parsed.learnedSummary) learnedSummary = String(parsed.learnedSummary).slice(0, 600);
                if (parsed.taskTitle) taskTitle = String(parsed.taskTitle).slice(0, 140);
                if (parsed.solutionAndReply) solutionDraft = String(parsed.solutionAndReply);
              } catch {}
            }
          }

          if (learnedSummary) {
            await prisma.systemAuditLog
              .create({
                data: {
                  action: 'SLACK_METHOD_LEARNED',
                  description: `[${senderName}] ${learnedSummary}`,
                  metadata: JSON.stringify({ channel: String(event.channel || ''), ts: event.ts, senderName, rawPreview: rawText.slice(0, 300) }),
                },
              })
              .catch(() => {});
          }

          if (isTaskOrRequest) {
            await prisma.task
              .create({
                data: {
                  title: `[Slack] ${taskTitle}`,
                  description: `De: ${senderName}\nMensaje: ${rawText}\n\nRespuesta Olimpo:\n${solutionDraft}`,
                  priority: 'High',
                  dueDate: new Date(Date.now() + 24 * 60 * 60 * 1000),
                },
              })
              .catch(() => {});

            if (process.env.NOTIFY_TEAM_PHONE) {
              enqueueWhatsAppMessage({
                to: process.env.NOTIFY_TEAM_PHONE,
                text:
                  `💬 *Nuevo mensaje/tarea en Slack*\n` +
                  `• *De:* ${senderName}\n` +
                  `• *Mensaje:* ${rawText}\n\n` +
                  `🪽 *Respuesta Olimpo:*\n${solutionDraft}`,
                senderName: 'Olimpo Slack Alert',
              });
            }
          }

          // Reply directly in Slack in #olimpo-equipo, @Olimpo mentions, or bot DMs
          if (shouldReplyInSlack) {
            await postSlackMessage({
              channel: event.channel,
              text: solutionDraft,
              threadTs: event.thread_ts || event.ts,
            });
          }
        } catch (err) {
          console.error('[Slack Webhook] Async processing error:', err);
        }
      });

      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ ok: true });
  } catch (error: any) {
    return NextResponse.json({ ok: false, error: error?.message }, { status: 500 });
  }
}
