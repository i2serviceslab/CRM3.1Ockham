import { NextResponse } from 'next/server';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { prisma } from '@/lib/prisma';
import { getSession, requireRole } from '@/lib/auth';
import { enqueueWhatsAppMessage } from '@/lib/whatsapp-queue';
import { postSlackMessage, SLACK_CHANNELS, notifySlackArgus } from '@/lib/slack-client';

export async function POST(request: Request) {
  try {
    const authHeader = request.headers.get('x-cron-secret') || request.headers.get('authorization')?.replace('Bearer ', '');
    const isCron = Boolean(process.env.CRON_SECRET && authHeader === process.env.CRON_SECRET);
    const session = isCron ? null : await getSession();

    if (!isCron && !requireRole(session, 'SUPER_ADMIN', 'TENANT_ADMIN')) {
      return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
    }

    const body = await request.json().catch(() => ({}));
    const mode = String(body?.mode || 'morning');

    if (mode === 'weekly') {
      const last7d = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
      const [newLeads7d, totalDeals, openTasks, meetings7d] = await Promise.all([
        prisma.contact.count({ where: { createdAt: { gte: last7d } } }),
        prisma.deal.count(),
        prisma.task.count({ where: { status: { not: 'COMPLETED' } } }),
        prisma.calendarEvent.count({ where: { startTime: { gte: last7d } } }),
      ]);
      const weeklyText =
        `📊 *Cierre Semanal — Copper Giant CRM*\n` +
        `• Leads captados (7 días): *${newLeads7d}*\n` +
        `• Reuniones registradas (7 días): *${meetings7d}*\n` +
        `• Deals activos en pipeline: *${totalDeals}*\n` +
        `• Tareas pendientes para la próxima semana: *${openTasks}*`;
      await postSlackMessage({ channel: SLACK_CHANNELS.team(), text: weeklyText });
      return NextResponse.json({ success: true, mode, newLeads7d, meetings7d, totalDeals, openTasks });
    }

    if (mode === 'reminders') {
      const now = new Date();
      const dueReminders = await prisma.task.findMany({
        where: {
          status: { not: 'COMPLETED' },
          title: { startsWith: '[REMINDER:' },
          dueDate: { lte: now },
        },
        take: 20,
      });
      let sentCount = 0;
      for (const r of dueReminders) {
        const m = r.title.match(/^\[REMINDER:([A-Z0-9]+)\]\s*(.+)$/);
        if (m) {
          const slackUserId = m[1];
          const reminderText = m[2];
          await postSlackMessage({
            channel: slackUserId,
            text: `⏰ *Recordatorio de Olimpo:*\n${reminderText}`,
          });
          await prisma.task.update({ where: { id: r.id }, data: { status: 'COMPLETED' } });
          sentCount++;
        }
      }
      return NextResponse.json({ success: true, mode, sentCount });
    }

    if (mode === 'followups') {
      const fiveDaysAgo = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000);
      const staleContacts = await prisma.contact.findMany({
        where: {
          updatedAt: { lt: fiveDaysAgo },
          stage: { in: ['Interested - considering', 'Interested - committed', 'Interested - early'] },
          leadScore: { gte: 40 },
        },
        orderBy: { leadScore: 'desc' },
        take: 8,
        select: { name: true, company: true, stage: true, leadScore: true },
      });
      if (staleContacts.length > 0) {
        const list = staleContacts
          .map((c) => `• *${c.name}* (${c.company || 'N/A'}) — ${c.stage} | Score ${c.leadScore}`)
          .join('\n');
        await postSlackMessage({
          channel: SLACK_CHANNELS.team(),
          text: `⏰ *Recordatorio de Follow-up (+5 días sin actividad):*\n${list}`,
        });
      }
      return NextResponse.json({ success: true, mode, staleCount: staleContacts.length });
    }

    if (mode === 'seo_daily') {
      const [radar, intent, sitemapRes, homeRes, invRes] = await Promise.all([
        fetch('https://coppergiant.com/api/seo-radar', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
        fetch('https://coppergiant.com/api/investor-intent', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
        fetch('https://coppergiant.com/sitemap.xml', { cache: 'no-store' }).then((r) => ({ ok: r.ok, status: r.status })).catch(() => ({ ok: false, status: 0 })),
        fetch('https://coppergiant.com/', { method: 'HEAD', cache: 'no-store' }).then((r) => r.status).catch(() => 0),
        fetch('https://coppergiant.com/investors.html', { method: 'HEAD', cache: 'no-store' }).then((r) => r.status).catch(() => 0),
      ]);

      const results = Array.isArray(radar?.latest?.results) ? radar.latest.results : [];
      const rankSummary = results
        .map((r: any) => `${r.q}: #${r.rank ?? 'N/A'} (AI Overview: ${r.hasAiOverview ? 'Sí' : 'No'}, Citado: ${r.aiCited ? 'Sí' : 'No'})`)
        .join('\n');

      let reportText =
        `📈 *Informe Diario Proactivo SEO — coppergiant.com*\n` +
        `• *Salud HTTP:* Home \`${homeRes}\` | Investors \`${invRes}\` | Sitemap \`${sitemapRes.status}\`\n` +
        `• *Páginas indexadas (Radar):* ${radar?.latest?.indexedCount ?? 'N/A'}\n` +
        (rankSummary ? `\n*Rankings rastreados:*\n${rankSummary}\n` : '');

      const geminiKey = process.env.GEMINI_API_KEY;
      if (geminiKey) {
        try {
          const genAI = new GoogleGenerativeAI(geminiKey);
          const model = genAI.getGenerativeModel({ model: 'gemini-2.5-flash' });
          const aiRes = await model.generateContent(
            `Eres Argus + Prometheus + Athena, equipo SEO proactivo de Copper Giant Resources Corp. (TSXV: CGNT, coppergiant.com).
Con estos datos reales de hoy:
- Home HTTP: ${homeRes} | Investors HTTP: ${invRes} | Sitemap HTTP: ${sitemapRes.status}
- Páginas indexadas (seo-radar): ${radar?.latest?.indexedCount ?? 'N/A'} (último scan: ${radar?.latest?.timestamp ?? 'N/A'})
- Rankings:
${rankSummary || 'Sin datos recientes'}
- Investor Intent segments: ${JSON.stringify(intent?.segments || {})}

Redacta un informe diario breve y accionable para Slack (usa UN SOLO asterisco *negrita*, viñetas •, nunca **doble**) con estas 3 secciones:
1. *Situación Actual SEO & Indexación*
2. *Hallazgos Importantes de Hoy*
3. *3 Ideas Concretas de Mejora Continua*
Firma al final: _👁️ Intervención: Argus + Prometheus + Athena_`
          );
          const txt = aiRes.response.text()?.trim();
          if (txt) {
            reportText = txt.replace(/\*\*(.+?)\*\*/g, '*$1*').replace(/^#{1,6}\s+(.+)$/gm, '*$1*');
          }
        } catch {}
      }

      const posted = await postSlackMessage({
        channel: SLACK_CHANNELS.seo(),
        text: reportText,
        username: 'Argus · Vigilante SEO',
        iconEmoji: ':eye:',
      });

      return NextResponse.json({ success: true, mode, posted });
    }

    if (mode === 'market_brevo') {
      const checks: string[] = [];
      try {
        const cgntRes = await fetch('https://query1.finance.yahoo.com/v8/finance/chart/CGNT.V?interval=1d&range=1d', {
          headers: { 'User-Agent': 'Mozilla/5.0' },
        });
        if (cgntRes.ok) {
          const j = await cgntRes.json();
          const meta = j?.chart?.result?.[0]?.meta;
          if (meta?.regularMarketPrice) {
            checks.push(`• *TSXV: CGNT:* $${meta.regularMarketPrice} ${meta.currency || 'CAD'}`);
          }
        }
      } catch {}

      if (process.env.BREVO_API_KEY) {
        try {
          const bRes = await fetch('https://api.brevo.com/v3/emailCampaigns?limit=3&sort=desc', {
            headers: { 'api-key': process.env.BREVO_API_KEY, Accept: 'application/json' },
          });
          if (bRes.ok) {
            const bData = await bRes.json();
            const campaigns = Array.isArray(bData?.campaigns) ? bData.campaigns : [];
            if (campaigns.length > 0) {
              const latest = campaigns[0];
              const stats = latest?.statistics?.globalStats || {};
              checks.push(
                `• *Brevo última campaña (${latest.name || 'N/A'}):* Enviados ${stats.sent ?? 0} | Hard bounces ${stats.hardBounces ?? 0} | Spam ${stats.complaints ?? 0}`
              );
            }
          }
        } catch {}
      }

      if (checks.length > 0) {
        await notifySlackArgus(`📈 *Radar Mercado & Brevo:*\n${checks.join('\n')}`);
      }
      return NextResponse.json({ success: true, mode, checks });
    }

    // Default: Morning Briefing + Infrastructure Heartbeat
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const endOfDay = new Date(startOfDay);
    endOfDay.setDate(endOfDay.getDate() + 1);
    const last24h = new Date(Date.now() - 24 * 60 * 60 * 1000);

    const [todayEvents, pendingTasks, recentContacts, admins, webOk] = await Promise.all([
      prisma.calendarEvent.findMany({
        where: { startTime: { gte: startOfDay, lt: endOfDay } },
        orderBy: { startTime: 'asc' },
        take: 10,
      }),
      prisma.task.findMany({
        where: { status: { not: 'COMPLETED' } },
        orderBy: { dueDate: 'asc' },
        take: 10,
      }),
      prisma.contact.count({
        where: { createdAt: { gte: last24h } },
      }),
      prisma.user.findMany({
        where: { role: { in: ['SUPER_ADMIN', 'TENANT_ADMIN'] } },
        select: { phone: true, name: true },
      }),
      fetch('https://coppergiant.com', { method: 'HEAD' })
        .then((r) => r.ok)
        .catch(() => false),
    ]);

    const lines = [
      `☀️ *Briefing Matutino — Copper Giant CRM*`,
      `• Contactos nuevos (24h): *${recentContacts}*`,
      `• Reuniones hoy: *${todayEvents.length}*`,
      `• Tareas pendientes: *${pendingTasks.length}*`,
    ];

    if (todayEvents.length > 0) {
      lines.push('', '*Agenda de hoy:*');
      todayEvents.slice(0, 4).forEach((e) => {
        lines.push(`- ${e.title} (${new Date(e.startTime).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' })})`);
      });
    }

    const text = lines.join('\n');
    await postSlackMessage({ channel: SLACK_CHANNELS.team(), text });
    await notifySlackArgus(
      `💚 *Heartbeat Infraestructura:* CRM DB OK | Web \`coppergiant.com\`: ${webOk ? 'ONLINE' : '⚠️ REVISAR'} | GHL: ${process.env.GHL_PRIVATE_TOKEN ? 'ON' : 'OFF'} | Brevo: ${process.env.BREVO_API_KEY ? 'ON' : 'OFF'}`
    );

    const recipients = admins.map((a) => a.phone).filter(Boolean);
    for (const phone of recipients) {
      enqueueWhatsAppMessage({ to: phone, text, senderName: 'Briefing Matutino' });
    }

    return NextResponse.json({
      success: true,
      mode: 'morning',
      recipientsCount: recipients.length,
      summary: { todayEvents: todayEvents.length, pendingTasks: pendingTasks.length, recentContacts, webOk },
    });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
