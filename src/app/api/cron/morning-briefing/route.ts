import { NextResponse } from 'next/server';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { prisma } from '@/lib/prisma';
import { getSession, requireRole } from '@/lib/auth';
import { enqueueWhatsAppMessage } from '@/lib/whatsapp-queue';
import { postSlackMessage, SLACK_CHANNELS, notifySlackArgus } from '@/lib/slack-client';
import {
  auditEcosystemConsistency,
  computeAgentAlignmentScore,
  getActiveZeusDoctrinesBlock,
  reviewRecentAgentActivity,
} from '@/lib/zeus-doctrine';
import {
  runDjGreeting,
  runIrReleaseRadar,
  runMarketAndIntentPulse,
  runMarketSessionReport,
  runPostDeployAudit,
  runRoadshowFollowupWatch,
  runTeamHandoffAndHygiene,
} from '@/lib/slack-proactive';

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
      // 1. Refresh & fetch SEO Radar, GEO (llms.txt), PageSpeed CWV, and link integrity
      await fetch('https://coppergiant.com/api/seo-radar/run', { method: 'POST', cache: 'no-store' }).catch(() => null);

      const [radar, intent, sitemapRes, homeRes, invRes, llmsRes, psiDesktop, psiMobile, newsHtml] = await Promise.all([
        fetch('https://coppergiant.com/api/seo-radar', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
        fetch('https://coppergiant.com/api/investor-intent', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
        fetch('https://coppergiant.com/sitemap.xml', { cache: 'no-store' }).then((r) => ({ ok: r.ok, status: r.status })).catch(() => ({ ok: false, status: 0 })),
        fetch('https://coppergiant.com/', { method: 'HEAD', cache: 'no-store' }).then((r) => r.status).catch(() => 0),
        fetch('https://coppergiant.com/investors.html', { method: 'HEAD', cache: 'no-store' }).then((r) => r.status).catch(() => 0),
        fetch('https://coppergiant.com/llms.txt', { method: 'HEAD', cache: 'no-store' }).then((r) => r.status).catch(() => 0),
        fetch('https://www.googleapis.com/pagespeedonline/v5/runPagespeed?url=https://coppergiant.com/&strategy=desktop&category=performance')
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
        fetch('https://www.googleapis.com/pagespeedonline/v5/runPagespeed?url=https://coppergiant.com/&strategy=mobile&category=performance')
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
        fetch('https://coppergiant.com/news.html', { cache: 'no-store' }).then((r) => (r.ok ? r.text() : '')).catch(() => ''),
      ]);

      // Check News Release PDF links for 404s (Idea 6)
      const pdfLinks = Array.from(newsHtml.matchAll(/href=["']([^"']+\.pdf)["']/gi))
        .map((m) => (m[1].startsWith('http') ? m[1] : `https://coppergiant.com/${m[1].replace(/^\//, '')}`))
        .slice(0, 12);
      const brokenLinks: string[] = [];
      await Promise.all(
        pdfLinks.map(async (u) => {
          const st = await fetch(u, { method: 'HEAD', cache: 'no-store' }).then((r) => r.status).catch(() => 0);
          if (st >= 400 || st === 0) brokenLinks.push(`${u} (HTTP ${st})`);
        })
      );

      // Extract Core Web Vitals summary (Idea 4)
      const cwvDesktopScore = psiDesktop?.lighthouseResult?.categories?.performance?.score != null
        ? Math.round(psiDesktop.lighthouseResult.categories.performance.score * 100)
        : 'N/A';
      const cwvDesktopLcp = psiDesktop?.lighthouseResult?.audits?.['largest-contentful-paint']?.displayValue || 'N/A';
      const cwvMobileScore = psiMobile?.lighthouseResult?.categories?.performance?.score != null
        ? Math.round(psiMobile.lighthouseResult.categories.performance.score * 100)
        : 'N/A';
      const cwvMobileLcp = psiMobile?.lighthouseResult?.audits?.['largest-contentful-paint']?.displayValue || 'N/A';

      // Compare against previous snapshot for ranking drops (Idea 2 & 3)
      const results = Array.isArray(radar?.latest?.results) ? radar.latest.results : [];
      const prevMap = new Map<string, number | null>(
        (Array.isArray(radar?.previous?.results) ? radar.previous.results : []).map((p: any) => [p.q, p.rank])
      );
      const rankSummary = results
        .map((r: any) => {
          const prev = prevMap.get(r.q);
          const delta = typeof prev === 'number' && typeof r.rank === 'number' ? prev - r.rank : 0;
          const deltaLabel = delta !== 0 ? ` (${delta > 0 ? `+${delta}` : delta})` : '';
          return `${r.q}: #${r.rank ?? 'N/A'}${deltaLabel} | AI Overview: ${r.hasAiOverview ? 'Sí' : 'No'} | Citado: ${r.aiCited ? 'Sí' : 'No'}`;
        })
        .join('\n');

      let reportText =
        `📈 *Informe Diario Proactivo SEO — coppergiant.com*\n` +
        `• *Salud & GEO:* Home \`${homeRes}\` | Investors \`${invRes}\` | Sitemap \`${sitemapRes.status}\` | llms.txt \`${llmsRes}\`\n` +
        `• *Core Web Vitals (PSI):* Desktop ${cwvDesktopScore}/100 (LCP ${cwvDesktopLcp}) | Mobile ${cwvMobileScore}/100 (LCP ${cwvMobileLcp})\n` +
        `• *PDFs / Enlaces rotos revisados (${pdfLinks.length}):* ${brokenLinks.length === 0 ? '0 rotos ✅' : brokenLinks.join(', ')}\n` +
        (rankSummary ? `\n*Rankings & GEO:*\n${rankSummary}\n` : '');

      const geminiKey = process.env.GEMINI_API_KEY;
      if (geminiKey) {
        try {
          const genAI = new GoogleGenerativeAI(geminiKey);
          const model = genAI.getGenerativeModel({ model: 'gemini-2.5-flash' });
          const aiRes = await model.generateContent(
            `Eres Argus + Prometheus + Athena, equipo SEO/GEO proactivo de Copper Giant Resources Corp. (TSXV: CGNT, coppergiant.com).
Con estos datos reales de hoy:
- Home HTTP: ${homeRes} | Investors HTTP: ${invRes} | Sitemap HTTP: ${sitemapRes.status} | llms.txt HTTP: ${llmsRes}
- Core Web Vitals (PageSpeed): Desktop ${cwvDesktopScore}/100 (LCP ${cwvDesktopLcp}) | Mobile ${cwvMobileScore}/100 (LCP ${cwvMobileLcp})
- PDFs/Enlaces revisados (${pdfLinks.length}): ${brokenLinks.length === 0 ? '0 rotos' : brokenLinks.join(', ')}
- Páginas indexadas (seo-radar): ${radar?.latest?.indexedCount ?? 'N/A'}
- Rankings & AI Overviews:
${rankSummary || 'Sin datos recientes'}
- Investor Intent: ${JSON.stringify(intent?.segments || {})}

REGLA ESTRICTA: NO sugieras crear artículos de blog ni noticias inventadas (solo se publican News Releases oficiales). Enfoca las recomendaciones en meta tags, CTR, FAQPage, llms.txt/GEO, Core Web Vitals y enlaces.
Redacta un informe diario breve para Slack (UN SOLO asterisco *negrita*, viñetas •, nunca **doble**) con:
1. *Situación Actual SEO, GEO & CWV*
2. *Hallazgos Importantes de Hoy*
3. *Mejoras Concretas (On-Page / GEO / Velocidad)*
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

      return NextResponse.json({
        success: true,
        mode,
        cwv: { cwvDesktopScore, cwvDesktopLcp, cwvMobileScore, cwvMobileLcp },
        brokenLinksCount: brokenLinks.length,
        posted,
      });
    }

    if (mode === 'zeus_daily') {
      const [activity, doctrineBlock, alignment, consistency] = await Promise.all([
        reviewRecentAgentActivity(24),
        getActiveZeusDoctrinesBlock(),
        computeAgentAlignmentScore(7),
        auditEcosystemConsistency(),
      ]);

      const topicPool = [
        'Tesis del proyecto Mocoa y diferenciación frente a pares de cobre',
        'Perfil ideal de inversor / fondo y criterios de scoring para leads',
        'Riesgo político/regulatorio en Colombia y narrativa institucional',
        'Voz, frases clave y tono auténtico de Ian Harris en correos e interviews',
        'Líneas rojas NI 43-101 y límites de comunicación pre-PEA Q4 2026',
      ];
      const suggestedTopic = topicPool[new Date().getDay() % topicPool.length];

      let zeusText =
        `⚡ *Veeduría Diaria de Zeus — Control de Agentes & Aprendizaje CEO*\n\n` +
        `• *Actividad (24h):* ${activity.totalEvents} eventos | *Alineación CEO (7d):* ${alignment.alignmentScorePct}% (${alignment.deviations} desviación/es).\n` +
        `• *Consistencia Web/SSOT:* ${consistency.ok ? 'OK' : consistency.issues.join('; ')} (SSOT v${consistency.ssotVersion}, Web HTTP ${consistency.webStatus}).\n` +
        `• *Tema sugerido para aprender hoy:* ${suggestedTopic} _(o dime tú, Ian, qué otro tema prefieres tratar hoy)_.\n` +
        `• *Sync con MIO:* ¿Tienes algún \`.md\`, nota de voz o actualización de *MIO* de hoy para convertirla en doctrina oficial?\n\n` +
        `_Intervención: ⚡ Zeus_`;

      if (process.env.GEMINI_API_KEY) {
        try {
          const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
          const model = genAI.getGenerativeModel({ model: 'gemini-2.5-flash' });
          const aiRes = await model.generateContent(
            `Eres ⚡ Zeus, el doble estratégico del CEO Ian Harris y veedor de todos los agentes de Copper Giant Resources Corp. (TSXV: CGNT).
En el canal privado #zeus-ian-doctrina (solo Ian Harris, Carvajal y tú), redacta un reporte diario breve usando formato Slack (UN SOLO asterisco *negrita*, viñetas •, nunca **doble**).

Datos reales:
- Actividad 24h (${activity.totalEvents} total): ${activity.events.slice(0, 12).map((e) => `[${e.action}] ${e.description}`).join(' | ') || 'Sin eventos.'}
- Score de Alineación CEO (7d): ${alignment.alignmentScorePct}% (${alignment.deviations} alertas de desviación, ${alignment.doctrinesLearned} doctrinas aprendidas)
- Consistencia Web vs SSOT: ${JSON.stringify(consistency)}
- Doctrina activa: ${doctrineBlock || 'En construcción inicial.'}
- Tema sugerido hoy: "${suggestedTopic}"

Estructura obligatoria:
1. *Veeduría & Alineación (${alignment.alignmentScorePct}%)*: resumen breve de lo ejecutado en 24h y estado de consistencia Web vs SSOT.
2. *Aprendizaje Proactivo (Ian & MIO)*: propone el tema de hoy ("${suggestedTopic}") PERO deja explícito que *Ian puede proponer cualquier otro tema que prefiera*, pide un \`.md\` o nota de voz de *MIO* si hay novedades, y haz 1 pregunta concreta de dilema ("¿Qué haría Ian si...?").
Cierra con: _Intervención: ⚡ Zeus_`
          );
          const txt = aiRes.response.text()?.trim();
          if (txt) {
            zeusText = txt.replace(/\*\*(.+?)\*\*/g, '*$1*').replace(/^#{1,6}\s+(.+)$/gm, '*$1*');
          }
        } catch {}
      }

      const posted = await postSlackMessage({
        channel: SLACK_CHANNELS.zeus(),
        text: zeusText,
        username: 'Zeus · Dirección Estratégica',
        iconEmoji: ':zap:',
      });

      return NextResponse.json({ success: true, mode, alignment, consistency, posted });
    }

    if (mode === 'zeus_weekly_board') {
      const last7d = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
      const [newLeads7d, totalDeals, openTasks, alignment, consistency] = await Promise.all([
        prisma.contact.count({ where: { createdAt: { gte: last7d } } }),
        prisma.deal.count(),
        prisma.task.count({ where: { status: { not: 'COMPLETED' } } }),
        computeAgentAlignmentScore(7),
        auditEcosystemConsistency(),
      ]);

      const boardText =
        `🏛️ *Board Prep Semanal de Zeus — Resumen Ejecutivo para Ian Harris*\n\n` +
        `• *Pipeline IR:* +${newLeads7d} leads nuevos (7d) | ${totalDeals} deals activos | ${openTasks} tareas abiertas.\n` +
        `• *Web & SSOT:* coppergiant.com HTTP ${consistency.webStatus} | SSOT v${consistency.ssotVersion} | ${consistency.ok ? 'Consistencia OK' : `⚠️ ${consistency.issues.join('; ')}`}.\n` +
        `• *Alineación del Olimpo:* ${alignment.alignmentScorePct}% (${alignment.totalActions} acciones, ${alignment.deviations} desviaciones, ${alignment.doctrinesLearned} doctrinas nuevas).\n` +
        `• *Foco Mocoa / PEA:* Preparación narrativa Q4 2026 PEA sin proyección económica prematura.\n` +
        `• *Decisiones pendientes de Ian:* ¿Qué reglas nuevas de *MIO* fijamos para la próxima semana?\n\n` +
        `_Intervención: ⚡ Zeus_`;

      const posted = await postSlackMessage({
        channel: SLACK_CHANNELS.zeus(),
        text: boardText,
        username: 'Zeus · Dirección Estratégica',
        iconEmoji: ':zap:',
      });

      return NextResponse.json({ success: true, mode, alignment, posted });
    }

    if (mode === 'proactive_morning') {
      const [irRadar, djMorning, roadshowWatch] = await Promise.all([
        runIrReleaseRadar(),
        runDjGreeting('morning'),
        runRoadshowFollowupWatch(),
      ]);
      return NextResponse.json({ success: true, mode, irRadar, djMorning, roadshowWatch });
    }

    if (mode === 'proactive_pulse') {
      const [marketPulse, roadshowWatch] = await Promise.all([
        runMarketAndIntentPulse(),
        runRoadshowFollowupWatch(),
      ]);
      return NextResponse.json({ success: true, mode, marketPulse, roadshowWatch });
    }

    if (mode === 'proactive_evening') {
      const [celebration, handoff] = await Promise.all([
        runTeamHandoffAndHygiene('celebration'),
        runTeamHandoffAndHygiene('handoff'),
      ]);
      return NextResponse.json({ success: true, mode, celebration, handoff });
    }

    if (mode === 'proactive_friday') {
      const [djFriday, hygiene] = await Promise.all([
        runDjGreeting('friday'),
        runTeamHandoffAndHygiene('hygiene'),
      ]);
      return NextResponse.json({ success: true, mode, djFriday, hygiene });
    }

    if (mode === 'post_deploy_audit') {
      const audit = await runPostDeployAudit();
      return NextResponse.json({ success: true, mode, audit });
    }

    if (mode === 'market_open' || mode === 'market_close') {
      const report = await runMarketSessionReport(mode === 'market_open' ? 'open' : 'close');
      return NextResponse.json({ success: true, mode, report });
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
