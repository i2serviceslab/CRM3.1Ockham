import { prisma } from '@/lib/prisma';
import { getCopperFactsSSOT } from '@/lib/copper-facts';
import { postSlackMessage, SLACK_CHANNELS } from '@/lib/slack-client';
import { enqueueWhatsAppMessage } from '@/lib/whatsapp-queue';
import { auditEcosystemConsistency } from '@/lib/zeus-doctrine';
import { checkMarketVolumeAnomalies, searchExternalMentions } from '@/lib/slack-skills';

const WEB_BASE = (process.env.COPPERGIANT_WEB_URL || 'https://coppergiant.com').replace(/\/$/, '');
const RADIO_URL = 'https://copper-giant-crm-3-ockham.wu48i0.easypanel.host/radio';

async function notifyAdminsWhatsApp(text: string, senderName: string) {
  try {
    const admins = await prisma.user.findMany({
      where: { role: { in: ['SUPER_ADMIN', 'TENANT_ADMIN'] } },
      select: { phone: true },
    });
    // Convert Slack *bold* and <url|label> into clean WhatsApp formatting
    const waText = text
      .replace(/<([^|>]+)\|([^>]+)>/g, '$2 ($1)')
      .replace(/`([^`]+)`/g, '$1');
    for (const phone of admins.map((a) => a.phone).filter(Boolean)) {
      enqueueWhatsAppMessage({ to: phone, text: waText, senderName });
    }
  } catch (e: any) {
    console.error('[ProactiveWA] notify error:', e?.message);
  }
}

/** #6, #8, #9: Detecta desfase News Release vs SSOT, PDFs rotos (404) y sugiere difusión Brevo */
export async function runIrReleaseRadar() {
  const [facts, newsHtml, invHtml] = await Promise.all([
    getCopperFactsSSOT(true),
    fetch(`${WEB_BASE}/news.html`, { cache: 'no-store' }).then((r) => (r.ok ? r.text() : '')).catch(() => ''),
    fetch(`${WEB_BASE}/investors.html`, { cache: 'no-store' }).then((r) => (r.ok ? r.text() : '')).catch(() => ''),
  ]);

  const pdfMatches = Array.from(`${newsHtml}\n${invHtml}`.matchAll(/href=["']([^"']+\.pdf[^"']*)["']/gi))
    .map((m) => (m[1].startsWith('http') ? m[1] : `${WEB_BASE}/${m[1].replace(/^\//, '')}`));
  const uniquePdfs = Array.from(new Set(pdfMatches)).slice(0, 15);

  const brokenPdfs: string[] = [];
  for (const url of uniquePdfs) {
    const status = await fetch(url, { method: 'HEAD', cache: 'no-store' }).then((r) => r.status).catch(() => 0);
    if (status !== 200) brokenPdfs.push(`${url} (HTTP ${status})`);
  }

  const latestTitle = facts.latestNews?.[0]?.title || '';
  const dueDiligenceCount = await prisma.contact.count({
    where: { stage: { contains: 'Due Diligence' } },
  });

  const alerts: string[] = [];
  if (brokenPdfs.length > 0) {
    alerts.push(`• *PDFs con error (#9):* ${brokenPdfs.join(', ')} — _Puedo buscar la ruta real en GitHub y repararlo._`);
  }
  if (latestTitle && newsHtml && !newsHtml.toLowerCase().includes(latestTitle.slice(0, 24).toLowerCase())) {
    alerts.push(`• *Desfase SSOT vs news.html (#6):* El comunicado "${latestTitle}" no coincide con el último listado en \`news.html\`.`);
  }
  if (dueDiligenceCount > 0 && latestTitle) {
    alerts.push(`• *Difusión sugerida (#8):* Tienes *${dueDiligenceCount}* contactos en *Due Diligence* listos para recibir actualización del último comunicado por Brevo.`);
  }

  let posted: any = { skipped: true };
  if (alerts.length > 0) {
    const irText = `📄 *Radar Proactivo IR & Releases (#ir-releases-y-deck)*\n${alerts.join('\n')}\n\n_Responde aquí en el hilo si quieres que repare enlaces o envíe la actualización por Brevo._\n_Intervención: 🦉 Athena + 💎 Plutus + 🔨 Hephaestus_`;
    posted = await postSlackMessage({
      channel: SLACK_CHANNELS.irReleases(),
      text: irText,
      username: 'Plutus · Investor Relations',
      iconEmoji: ':gem:',
    });
    await postSlackMessage({
      channel: SLACK_CHANNELS.team(),
      text: irText,
      username: 'Plutus · Investor Relations',
      iconEmoji: ':gem:',
    });
  }

  return { checkedPdfs: uniquePdfs.length, brokenPdfs, alertsCount: alerts.length, posted };
}

/** #7, #17, #23: Verificación post-deploy de coppergiant.com y consistencia Web vs SSOT */
export async function runPostDeployAudit() {
  const [consistency, homeRes, invRes, llmsRes, sitemapRes] = await Promise.all([
    auditEcosystemConsistency(),
    fetch(`${WEB_BASE}/`, { cache: 'no-store' }).then(async (r) => ({ status: r.status, html: await r.text() })).catch(() => ({ status: 0, html: '' })),
    fetch(`${WEB_BASE}/investors.html`, { method: 'HEAD', cache: 'no-store' }).then((r) => r.status).catch(() => 0),
    fetch(`${WEB_BASE}/llms.txt`, { method: 'HEAD', cache: 'no-store' }).then((r) => r.status).catch(() => 0),
    fetch(`${WEB_BASE}/sitemap.xml`, { method: 'HEAD', cache: 'no-store' }).then((r) => r.status).catch(() => 0),
  ]);

  const h1Count = (homeRes.html.match(/<h1\b/gi) || []).length;
  const jsonLdCount = (homeRes.html.match(/application\/ld\+json/gi) || []).length;

  const issues: string[] = [...consistency.issues];
  if (homeRes.status !== 200) issues.push(`Home devolvió HTTP ${homeRes.status}`);
  if (invRes !== 200) issues.push(`investors.html devolvió HTTP ${invRes}`);
  if (llmsRes !== 200) issues.push(`llms.txt devolvió HTTP ${llmsRes}`);
  if (sitemapRes !== 200) issues.push(`sitemap.xml devolvió HTTP ${sitemapRes}`);
  if (h1Count === 0) issues.push('Falta etiqueta <h1> en Home (propuesta lista en Repowebcopper).');

  const summary =
    `🔍 *Auditoría Post-Deploy & Consistencia (#7 / #17 / #23)*\n` +
    `• *Rutas:* Home \`${homeRes.status}\` | Investors \`${invRes}\` | llms.txt \`${llmsRes}\` | Sitemap \`${sitemapRes}\`\n` +
    `• *On-Page Home:* \`<h1>\`=${h1Count} | JSON-LD=${jsonLdCount}\n` +
    `• *Consistencia SSOT:* ${consistency.ok ? 'Alineado' : `⚠️ ${consistency.issues.join('; ')}`}\n` +
    (issues.length ? `• *Acciones sugeridas:* ${issues.join(' | ')}\n_Responde "aplica" si quieres que parchee GitHub y redespliegue._` : '• *Estado:* Todo verificado en orden.') +
    `\n\n_Intervención: 🔨 Hephaestus + 👁️ Argus_`;

  const posted = await postSlackMessage({
    channel: SLACK_CHANNELS.seo(),
    text: summary,
    username: 'Hephaestus · Ingeniería & Infraestructura',
    iconEmoji: ':hammer:',
  });
  await postSlackMessage({
    channel: SLACK_CHANNELS.team(),
    text: summary,
    username: 'Hephaestus · Ingeniería & Infraestructura',
    iconEmoji: ':hammer:',
  });

  if (!consistency.ok) {
    await postSlackMessage({
      channel: SLACK_CHANNELS.zeus(),
      text: `⚡ *Desfase Web vs SSOT detectado (#23):* ${consistency.issues.join(' | ')}\n_Intervención: ⚡ Zeus_`,
      username: 'Zeus · Dirección Estratégica',
      iconEmoji: ':zap:',
    }).catch(() => {});
  }

  return { ok: issues.length === 0, issues, posted };
}

/** #13, #15: Reuniones completadas sin follow-up en 24h + Recordatorios DM de compromisos próximos */
export async function runRoadshowFollowupWatch() {
  const cutoff24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const completedMeetings = await prisma.summitMeeting.findMany({
    where: { status: 'Completada', updatedAt: { lte: cutoff24h } },
    include: { contact: true, event: true },
    take: 10,
  });

  const pendingFollowups: string[] = [];
  for (const m of completedMeetings) {
    const recentEmail = await prisma.timelineActivity.findFirst({
      where: { contactId: m.contactId, type: 'EMAIL', createdAt: { gte: m.createdAt } },
    });
    if (!recentEmail) {
      pendingFollowups.push(`• *${m.contact.name}* (${m.contact.company || 'N/A'}) — evento *${m.event.name}* (${m.contact.email || 'sin email'})`);
    }
  }

  let roadshowPosted: any = { skipped: true };
  if (pendingFollowups.length > 0) {
    roadshowPosted = await postSlackMessage({
      channel: SLACK_CHANNELS.roadshows(),
      text: `✈️ *Reuniones sin Follow-up enviado (+24h) (#13)*\n${pendingFollowups.join('\n')}\n\n_Dime en el hilo: "Envía follow-up con el Deck a [nombre]" y lo despacho por Brevo._\n_Intervención: 💎 Plutus + ⏳ Chronos_`,
      username: 'Plutus · Investor Relations',
      iconEmoji: ':gem:',
    });
  }

  // #15: Tareas que vencen en las próximas 24h
  const now = new Date();
  const in24h = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const dueSoon = await prisma.task.findMany({
    where: {
      status: { not: 'COMPLETED' },
      dueDate: { gte: now, lte: in24h },
    },
    take: 8,
  });

  let reminderPosted: any = { skipped: true };
  if (dueSoon.length > 0) {
    reminderPosted = await postSlackMessage({
      channel: SLACK_CHANNELS.team(),
      text: `⏳ *Recordatorio de Compromisos Próximos (<24h) (#15)*\n${dueSoon.map((t) => `• *${t.title}* (${t.priority})`).join('\n')}\n\n_Intervención: ⏳ Chronos_`,
      username: 'Chronos · Agenda & Recordatorios',
      iconEmoji: ':hourglass_flowing_sand:',
    });
  }

  return { pendingFollowupsCount: pendingFollowups.length, dueSoonCount: dueSoon.length, roadshowPosted, reminderPosted };
}

/** #16, #18, #19: Movimiento brusco de mercado (>=4%), picos de investor-intent y diagnóstico Argus */
export async function runMarketAndIntentPulse() {
  const syms = [
    { sym: 'CGNT.V', label: 'TSXV: CGNT' },
    { sym: 'CGNRF', label: 'OTCQX: CGNRF' },
    { sym: 'HG=F', label: 'Cobre (HG=F)' },
  ];

  const movers: string[] = [];
  for (const s of syms) {
    try {
      const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(s.sym)}?interval=1d&range=2d`, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
      });
      if (!r.ok) continue;
      const j = await r.json();
      const meta = j?.chart?.result?.[0]?.meta;
      const price = meta?.regularMarketPrice;
      const prev = meta?.chartPreviousClose || meta?.previousClose;
      if (price && prev) {
        const pct = ((price - prev) / prev) * 100;
        if (Math.abs(pct) >= 4) {
          movers.push(`• *${s.label}:* $${price} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%)`);
        }
      }
    } catch {}
  }

  const volAnomalies = (await checkMarketVolumeAnomalies().catch(() => [])).filter((v) => v.anomalous);
  for (const va of volAnomalies) {
    movers.push(`• *Volumen atípico ${va.symbol}:* ${va.latestVolume.toLocaleString()} (${va.ratio}x promedio)`);
  }

  let marketPosted: any = { skipped: true };
  if (movers.length > 0) {
    const marketText = `📈 *Alerta de Movimiento Brusco de Mercado (#16)*\n${movers.join('\n')}\n\n_¿Quieres que comparemos ahora contra pares mineros?_\n_Intervención: 👁️ Argus_`;
    marketPosted = await postSlackMessage({
      channel: SLACK_CHANNELS.alerts(),
      text: marketText,
      username: 'Argus · Vigilante de Mercados',
      iconEmoji: ':eye:',
    });
    await postSlackMessage({
      channel: SLACK_CHANNELS.team(),
      text: marketText,
      username: 'Argus · Vigilante de Mercados',
      iconEmoji: ':eye:',
    });
    await notifyAdminsWhatsApp(marketText, 'Argus · Mercado');
  }

  // #18: Picos de investor-intent
  const intent = await fetch(`${WEB_BASE}/api/investor-intent`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const totalIntent = Number(intent?.totalEvents || intent?.total || 0);
  let intentPosted: any = { skipped: true };
  if (totalIntent >= 20) {
    intentPosted = await postSlackMessage({
      channel: SLACK_CHANNELS.seo(),
      text: `🔥 *Pulso de Intención de Inversionistas (#18):* ${totalIntent} eventos registrados en \`coppergiant.com/investors.html\`.\n_Intervención: 👁️ Argus + 💎 Plutus_`,
      username: 'Argus · Vigilante de Mercados',
      iconEmoji: ':eye:',
    });
  }

  // #19: Auto-diagnóstico rápido de la web principal en #alertas-argus si hay caída
  const t0 = Date.now();
  const webCheck = await fetch(`${WEB_BASE}/`, { method: 'HEAD', cache: 'no-store' })
    .then((r) => ({ ok: r.ok, status: r.status, ms: Date.now() - t0 }))
    .catch((e: any) => ({ ok: false, status: 0, ms: Date.now() - t0, err: e?.message }));

  let argusDiagPosted: any = { skipped: true };
  if (!webCheck.ok) {
    argusDiagPosted = await postSlackMessage({
      channel: SLACK_CHANNELS.alerts(),
      text: `🚨 *Auto-Diagnóstico Argus (#19):* \`${WEB_BASE}\` respondió HTTP ${webCheck.status} (${webCheck.ms}ms).\n_Hephaestus está listo: responde "redespliega web" para lanzar el webhook de EasyPanel._\n_Intervención: 👁️ Argus + 🔨 Hephaestus_`,
      username: 'Argus · Vigilante de Mercados',
      iconEmoji: ':eye:',
    });
  }

  return { moversCount: movers.length, totalIntent, webCheck, marketPosted, intentPosted, argusDiagPosted };
}

/** #26: DJ de Arrancada (mañana) / Viernes Tarde en #musica-y-vibe */
export async function runDjGreeting(slot: 'morning' | 'friday') {
  const text =
    slot === 'friday'
      ? `🎧 *DJ Olimpo — Modo Viernes Tarde (#26)*\n¡Buen cierre de semana! Te recomiendo activar *🌴 Afrobeat Vibes* o *💃 Latin Music* en vivo:\n• Escucha aquí: ${RADIO_URL}\n• O escribe aquí mismo \`afrobeat\` o \`latin\` para ponerla en cola.\n\n_Intervención: 🎧 DJ Olimpo_`
      : `☕ *DJ Olimpo — Arrancada de Jornada (#26)*\nEmpieza el día con *🧠 Modo Deep Focus* o *☀️ Modo Buena Vibra*:\n• Escucha 24/7 aquí: ${RADIO_URL}\n• O pide cualquier canción/emisora escribiendo aquí mismo.\n\n_Intervención: 🎧 DJ Olimpo_`;

  return postSlackMessage({
    channel: SLACK_CHANNELS.music(),
    text,
    username: 'DJ Olimpo',
    iconEmoji: ':headphones:',
  });
}

/** #28 Celebración, #29 Higiene CRM, #30 Handoff Fin de Día */
export async function runTeamHandoffAndHygiene(kind: 'hygiene' | 'handoff' | 'celebration') {
  const last24h = new Date(Date.now() - 24 * 60 * 60 * 1000);

  if (kind === 'celebration') {
    const advanced = await prisma.timelineActivity.findMany({
      where: {
        createdAt: { gte: last24h },
        type: 'STAGE_CHANGE',
        OR: [{ title: { contains: 'Due Diligence' } }, { title: { contains: 'Committed' } }, { title: { contains: 'Meeting' } }],
      },
      include: { contact: true },
      take: 5,
    });
    if (advanced.length === 0) return { skipped: true, reason: 'no_milestones' };
    return postSlackMessage({
      channel: SLACK_CHANNELS.team(),
      text: `🎉 *Hitos del Equipo en las últimas 24h (#28)*\n${advanced.map((a) => `• *${a.contact.name}* (${a.contact.company || 'Fondo'}) -> ${a.title}`).join('\n')}\n\n_Intervención: ⚡ Zeus + 🪽 Hermes_`,
      username: 'Zeus · Dirección Estratégica',
      iconEmoji: ':zap:',
    });
  }

  if (kind === 'hygiene') {
    const [noEmailCount, openTasksCount, contacts] = await Promise.all([
      prisma.contact.count({ where: { OR: [{ email: null }, { email: '' }] } }),
      prisma.task.count({ where: { status: { not: 'COMPLETED' } } }),
      prisma.contact.findMany({ where: { email: { not: null } }, select: { email: true } }),
    ]);
    const counts = new Map<string, number>();
    for (const c of contacts) {
      const e = String(c.email || '').trim().toLowerCase();
      if (e) counts.set(e, (counts.get(e) || 0) + 1);
    }
    const dupGroups = Array.from(counts.values()).filter((n) => n > 1).length;

    return postSlackMessage({
      channel: SLACK_CHANNELS.directory(),
      text: `🧹 *Higiene Semanal del CRM (#29)*\n• *Grupos duplicados por email:* ${dupGroups}\n• *Contactos sin email:* ${noEmailCount}\n• *Tareas abiertas:* ${openTasksCount}\n\n_Dime "Themis, lista o fusiona duplicados" para limpiar desde aquí._\n_Intervención: ⚖️ Themis_`,
      username: 'Themis · QA & Precisión',
      iconEmoji: ':scales:',
    });
  }

  // handoff (#30)
  const logs = await prisma.systemAuditLog.findMany({
    where: { createdAt: { gte: last24h } },
    select: { action: true },
  });
  const emailsSent = logs.filter((l) => l.action.includes('EMAIL') || l.action.includes('PRESENTATION')).length;
  const codePatches = logs.filter((l) => l.action.includes('GITHUB') || l.action.includes('DEPLOY')).length;
  const queries = logs.filter((l) => l.action === 'SLACK_QUERY').length;
  const contactsAdded = await prisma.contact.count({ where: { createdAt: { gte: last24h } } });

  return postSlackMessage({
    channel: SLACK_CHANNELS.team(),
    text:
      `🌙 *Resumen Fin de Día / Handoff (#30)*\n` +
      `• *Consultas y acciones en Slack hoy:* ${queries}\n` +
      `• *Contactos nuevos en CRM:* ${contactsAdded}\n` +
      `• *Correos / Presentaciones enviados:* ${emailsSent}\n` +
      `• *Commits / Deploys remotos:* ${codePatches}\n\n` +
      `_Intervención: 🏛️ Metis + 🪽 Hermes_`,
    username: 'Metis · Jefa de Despacho',
    iconEmoji: ':classical_building:',
  });
}

/** Reporte programado de Apertura / Cierre de Mercado + Sentimiento Social y Menciones */
export async function runMarketSessionReport(session: 'open' | 'close') {
  const syms = [
    { sym: 'CGNT.V', label: 'TSXV: CGNT' },
    { sym: 'CGNRF', label: 'OTCQX: CGNRF' },
    { sym: 'HG=F', label: 'Cobre (HG=F)' },
  ];

  const [quotes, volAnomalies, mentionsRes, intentRes] = await Promise.all([
    Promise.all(
      syms.map(async (s) => {
        try {
          const r = await fetch(
            `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(s.sym)}?interval=1d&range=2d`,
            { headers: { 'User-Agent': 'Mozilla/5.0' }, cache: 'no-store' }
          );
          if (!r.ok) return `• *${s.label}:* Sin datos`;
          const j = await r.json();
          const meta = j?.chart?.result?.[0]?.meta;
          const price = meta?.regularMarketPrice;
          const prev = meta?.chartPreviousClose || meta?.previousClose;
          if (!price) return `• *${s.label}:* Sin cotización`;
          const pct = prev ? ((price - prev) / prev) * 100 : 0;
          const arrow = pct > 0 ? '🟢 +' : pct < 0 ? '🔴 ' : '⚪ ';
          return `• *${s.label}:* $${Number(price).toFixed(2)} ${meta?.currency || ''} (${arrow}${pct.toFixed(2)}%)`;
        } catch {
          return `• *${s.label}:* Error de consulta`;
        }
      })
    ),
    checkMarketVolumeAnomalies().catch(() => []),
    searchExternalMentions().catch(() => ({ ok: false, mentions: [] })),
    fetch(`${WEB_BASE}/api/investor-intent`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
  ]);

  const volLines = (volAnomalies || []).map(
    (v: any) => `• *Volumen ${v.symbol}:* ${Number(v.latestVolume || 0).toLocaleString()} (${v.ratio}x prom. 15d${v.anomalous ? ' 🔥 ATÍPICO' : ''})`
  );

  const mentions = Array.isArray((mentionsRes as any)?.mentions) ? (mentionsRes as any).mentions : [];
  const cgMentions = mentions.filter((m: any) => m.category === 'copperGiant').slice(0, 2);
  const ianMentions = mentions.filter((m: any) => m.category === 'ianHarris').slice(0, 2);
  const cuMentions = mentions.filter((m: any) => m.category === 'copperSector').slice(0, 2);
  const combinedMentions = [...cgMentions, ...ianMentions, ...cuMentions];

  const totalIntent = Number(intentRes?.totalEvents || intentRes?.total || 0);
  const title =
    session === 'open'
      ? '🔔 *Apertura de Mercado & Pulso Social (09:35 ET)*'
      : '🔕 *Cierre de Mercado & Sentimiento Social (16:10 ET)*';

  const lines = [
    title,
    '',
    '*📊 Cotización & Volumen:*',
    ...quotes,
    ...(volLines.length ? volLines : []),
    '',
    '*🌐 Sentimiento Social & Noticias (Copper Giant / Ian Harris / Cobre):*',
    `• *Intención de inversionistas (web):* ${totalIntent} eventos en \`coppergiant.com/investors.html\``,
    combinedMentions.length > 0
      ? `• *Titulares recientes (${combinedMentions.length}):*\n${combinedMentions
          .map((m: any) => `  - *[${m.label}]* ${m.link ? `<${m.link}|${m.title}>` : m.title}`)
          .join('\n')}`
      : '• *Titulares recientes:* Sin nuevas menciones indexadas en las últimas horas.',
    '',
    '_Intervención: 👁️ Argus + 🦉 Athena_',
  ];

  const text = lines.join('\n');
  const [alertsPost, teamPost] = await Promise.all([
    postSlackMessage({
      channel: SLACK_CHANNELS.alerts(),
      text,
      username: 'Argus · Vigilante de Mercados',
      iconEmoji: ':eye:',
    }),
    postSlackMessage({
      channel: SLACK_CHANNELS.team(),
      text,
      username: 'Argus · Vigilante de Mercados',
      iconEmoji: ':eye:',
    }),
    notifyAdminsWhatsApp(text, session === 'open' ? 'Argus · Apertura Mercado' : 'Argus · Cierre Mercado'),
  ]);

  return { session, quotesCount: quotes.length, mentionsCount: combinedMentions.length, totalIntent, alertsPost, teamPost };
}

/** Radar proactivo de noticias nuevas: Cobre, Copper Giant e Ian Harris (sin duplicados) */
export async function runEcosystemNewsRadar() {
  const res = await searchExternalMentions().catch(() => ({ ok: false, mentions: [] }));
  const all = Array.isArray((res as any)?.mentions) ? (res as any).mentions : [];
  if (all.length === 0) return { ok: true, postedCount: 0 };

  const recentSeen = await prisma.systemAuditLog.findMany({
    where: {
      action: 'NEWS_RADAR_SEEN',
      createdAt: { gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) },
    },
    select: { description: true },
  });
  const seenSet = new Set(recentSeen.map((r) => r.description));

  const fresh = all
    .filter((m: any) => {
      const key = (m.link || m.title || '').slice(0, 220);
      return key && !seenSet.has(key);
    })
    .slice(0, 6);

  if (fresh.length === 0) return { ok: true, postedCount: 0 };

  for (const item of fresh) {
    const key = (item.link || item.title || '').slice(0, 220);
    await prisma.systemAuditLog.create({
      data: {
        action: 'NEWS_RADAR_SEEN',
        description: key,
        metadata: JSON.stringify({ category: item.category, title: item.title, pubDate: item.pubDate }),
      },
    });
  }

  const lines = [
    `📰 *Radar de Noticias — Cobre, Copper Giant e Ian Harris (${fresh.length} nuevas)*`,
    ...fresh.map((m: any) => `• *[${m.label}]* ${m.link ? `<${m.link}|${m.title}>` : m.title}`),
    '',
    '_Intervención: 🦉 Athena + 👁️ Argus_',
  ];
  const text = lines.join('\n');

  await Promise.all([
    postSlackMessage({
      channel: SLACK_CHANNELS.alerts(),
      text,
      username: 'Athena · Inteligencia de Noticias',
      iconEmoji: ':owl:',
    }),
    postSlackMessage({
      channel: SLACK_CHANNELS.team(),
      text,
      username: 'Athena · Inteligencia de Noticias',
      iconEmoji: ':owl:',
    }),
    notifyAdminsWhatsApp(text, 'Athena · Radar Noticias'),
  ]);

  return { ok: true, postedCount: fresh.length };
}
