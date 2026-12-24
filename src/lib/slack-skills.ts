import { prisma } from '@/lib/prisma';
import { COPPER_GIANT_TENANT_ID } from '@/lib/auth';
import { getGhlConfig, ghlFetch, syncContactToBrevo, upsertContactToGhl } from '@/lib/ghl';
import { checkRedLines, reportDeviationToZeus } from '@/lib/zeus-doctrine';

/** #12: Radiografía cruzada CRM + GHL + Brevo */
export async function crossCheckContactEcosystem(query: string) {
  const q = String(query || '').trim();
  const isEmail = q.includes('@');

  const crmMatch = await prisma.contact.findFirst({
    where: isEmail
      ? { email: q.toLowerCase() }
      : { OR: [{ name: { contains: q } }, { email: { contains: q } }, { company: { contains: q } }] },
    select: { id: true, name: true, email: true, phone: true, company: true, stage: true, investorType: true, source: true, updatedAt: true },
  });

  const targetEmail = (crmMatch?.email || (isEmail ? q : '')).toLowerCase();

  let ghlData: any = null;
  try {
    const { locationId } = getGhlConfig();
    const gRes = await ghlFetch(`/contacts/?locationId=${locationId}&query=${encodeURIComponent(targetEmail || q)}&limit=3`).catch(() => null);
    const list = gRes?.body?.contacts || [];
    ghlData = list.length > 0 ? { found: true, contact: { id: list[0].id, name: list[0].contactName || list[0].email, email: list[0].email, tags: list[0].tags, dateAdded: list[0].dateAdded } } : { found: false };
  } catch (e: any) {
    ghlData = { error: e?.message || 'Error consultando GHL' };
  }

  let brevoData: any = null;
  if (process.env.BREVO_API_KEY && targetEmail) {
    try {
      const bRes = await fetch(`https://api.brevo.com/v3/contacts/${encodeURIComponent(targetEmail)}`, {
        headers: { 'api-key': process.env.BREVO_API_KEY, Accept: 'application/json' },
      });
      if (bRes.ok) {
        const bj = await bRes.json();
        brevoData = { found: true, id: bj.id, email: bj.email, emailBlacklisted: bj.emailBlacklisted, listIds: bj.listIds };
      } else {
        brevoData = { found: false, status: bRes.status };
      }
    } catch (e: any) {
      brevoData = { error: e?.message || 'Error consultando Brevo' };
    }
  } else {
    brevoData = { skipped: !targetEmail ? 'Sin email para consultar Brevo' : 'BREVO_API_KEY no configurada' };
  }

  return { query: q, crm: crmMatch || { found: false }, ghl: ghlData, brevo: brevoData };
}

/** #13: Limpieza de rebotes/blacklisted de Brevo -> CRM + GHL */
export async function syncBrevoBouncesToCrm() {
  if (!process.env.BREVO_API_KEY) return { ok: false, error: 'BREVO_API_KEY no configurada' };
  const bRes = await fetch('https://api.brevo.com/v3/contacts?limit=50&sort=desc', {
    headers: { 'api-key': process.env.BREVO_API_KEY, Accept: 'application/json' },
  }).then((r) => (r.ok ? r.json() : null)).catch(() => null);

  const blacklisted = (bRes?.contacts || []).filter((c: any) => c.emailBlacklisted);
  let markedInCrm = 0;
  const affected: string[] = [];

  for (const b of blacklisted) {
    const email = String(b.email || '').toLowerCase();
    if (!email) continue;
    const c = await prisma.contact.findFirst({ where: { email } });
    if (c) {
      if (!String(c.notes || '').includes('[BREVO_BOUNCE]')) {
        await prisma.contact.update({
          where: { id: c.id },
          data: { notes: `${c.notes ? `${c.notes}\n` : ''}[BREVO_BOUNCE] Email rebotado/bloqueado en Brevo.` },
        });
        await prisma.timelineActivity.create({
          data: { contactId: c.id, type: 'NOTE', title: 'Rebote detectado en Brevo', description: `Email ${email} marcado como blacklisted en Brevo.` },
        }).catch(() => {});
        upsertContactToGhl({ name: c.name, email, tags: 'Brevo Bounce' }).catch(() => {});
        markedInCrm++;
      }
      affected.push(email);
    }
  }

  return { ok: true, checked: (bRes?.contacts || []).length, blacklistedFound: blacklisted.length, markedInCrm, affected };
}

/** #15: Enriquecimiento rápido desde dominio corporativo */
export async function enrichCompanyProfile(emailOrDomain: string) {
  const raw = String(emailOrDomain || '').trim().toLowerCase();
  const domain = raw.includes('@') ? raw.split('@')[1] : raw.replace(/^https?:\/\//, '').split('/')[0];
  if (!domain || /^(gmail|hotmail|outlook|yahoo|icloud|protonmail)\./i.test(domain)) {
    return { skipped: true, reason: 'Dominio personal/gratuito o inválido.' };
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const res = await fetch(`https://${domain}`, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return { ok: false, domain, status: res.status };
    const html = await res.text();
    const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').trim().slice(0, 140);
    const desc = (html.match(/<meta[^>]*name=["']description["'][^>]*content=["']([^"']*)["']/i)?.[1] || '').trim().slice(0, 260);
    const isFund = /\b(capital|fund|asset|invest|ventures|partners|mining|equity|wealth)\b/i.test(`${title} ${desc}`);
    return {
      ok: true,
      domain,
      title,
      description: desc,
      suggestedInvestorType: isFund ? 'Institutional Fund / Family Office' : 'Corporate / Industry',
    };
  } catch (e: any) {
    return { ok: false, domain, error: e?.message };
  }
}

/** #11 & #26: Envío masivo por Brevo con freno de seguridad (>10 correos requiere confirmed=true) */
export async function batchSendEmailWithSafety(params: {
  emails?: string[];
  stageFilter?: string;
  subject: string;
  bodyHtml: string;
  confirmed?: boolean;
  authorName: string;
}) {
  const brevoKey = process.env.BREVO_API_KEY;
  if (!brevoKey) return { ok: false, error: 'BREVO_API_KEY no configurada' };

  const veto = await checkRedLines(`${params.subject}\n${params.bodyHtml}`);
  if (veto.blocked) {
    await reportDeviationToZeus(`batch_send_email (${params.authorName})`, veto.reasons.join(' | '));
    return { ok: false, blockedByZeusVeto: true, reasons: veto.reasons };
  }

  let targets: Array<{ id?: string; name: string; email: string }> = [];
  if (Array.isArray(params.emails) && params.emails.length > 0) {
    const clean = Array.from(new Set(params.emails.map((e) => String(e).trim().toLowerCase()).filter(Boolean))).slice(0, 50);
    const matched = await prisma.contact.findMany({ where: { email: { in: clean } }, select: { id: true, name: true, email: true } });
    const byEmail = new Map(matched.map((m) => [String(m.email).toLowerCase(), m]));
    targets = clean.map((e) => ({ id: byEmail.get(e)?.id, name: byEmail.get(e)?.name || e.split('@')[0], email: e }));
  } else if (params.stageFilter) {
    const rows = await prisma.contact.findMany({
      where: { stage: { contains: params.stageFilter }, email: { not: null } },
      take: 50,
      select: { id: true, name: true, email: true },
    });
    targets = rows.filter((r) => r.email).map((r) => ({ id: r.id, name: r.name, email: String(r.email).toLowerCase() }));
  }

  if (targets.length === 0) return { ok: false, error: 'No se encontraron destinatarios con email válido.' };

  if (targets.length > 10 && !params.confirmed) {
    return {
      ok: false,
      requiresConfirmation: true,
      recipientCount: targets.length,
      previewRecipients: targets.slice(0, 8).map((t) => `${t.name} (${t.email})`),
      message: `Freno de seguridad: vas a enviar correo a ${targets.length} contactos. Responde "confirmo envío" para ejecutarlo.`,
    };
  }

  let sentCount = 0;
  let failedCount = 0;
  for (const t of targets) {
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': brevoKey, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        sender: { name: 'Copper Giant Resources Corp.', email: 'info@coppergiant.com' },
        to: [{ email: t.email, name: t.name }],
        subject: params.subject,
        htmlContent: `${params.bodyHtml.replace(/\{\{name\}\}/gi, t.name)}<p>Best regards,<br/>Copper Giant Investor Relations</p>`,
      }),
    }).catch(() => null);

    if (res?.ok) {
      sentCount++;
      if (t.id) {
        await prisma.timelineActivity.create({
          data: { contactId: t.id, type: 'EMAIL', title: `Email Lote: ${params.subject.slice(0, 70)}`, description: `Enviado desde Slack por ${params.authorName}` },
        }).catch(() => {});
      }
    } else {
      failedCount++;
    }
  }

  return { ok: true, totalTargets: targets.length, sentCount, failedCount };
}

/** #27: Deshacer último cambio de etapa en lote en CRM */
export async function undoLastCrmBatchAction(authorName: string) {
  const lastBatch = await prisma.systemAuditLog.findFirst({
    where: { action: 'SLACK_BATCH_STAGE' },
    orderBy: { createdAt: 'desc' },
  });
  if (!lastBatch?.metadata) {
    return { ok: false, error: 'No encontré ningún cambio de etapa en lote reciente para revertir.' };
  }
  try {
    const meta = JSON.parse(lastBatch.metadata);
    const items: Array<{ id: string; prevStage: string }> = Array.isArray(meta.previousStages) ? meta.previousStages : [];
    if (items.length === 0) {
      return { ok: false, error: 'El último cambio en lote no tiene snapshot de etapas previas para revertir.' };
    }
    let restored = 0;
    for (const it of items) {
      await prisma.contact.update({ where: { id: it.id }, data: { stage: it.prevStage } }).catch(() => {});
      restored++;
    }
    await prisma.systemAuditLog.create({
      data: {
        tenantId: COPPER_GIANT_TENANT_ID,
        action: 'SLACK_BATCH_STAGE_UNDO',
        description: `[${authorName}] Revirtió ${restored} contactos a su etapa anterior.`,
      },
    }).catch(() => {});
    return { ok: true, restoredCount: restored, revertedFrom: meta.newStage };
  } catch (e: any) {
    return { ok: false, error: e?.message };
  }
}

/** #22: Alerta de volumen atípico (>2x promedio 10d) en CGNT.V / CGNRF */
export async function checkMarketVolumeAnomalies() {
  const syms = ['CGNT.V', 'CGNRF'];
  const results: any[] = [];
  for (const sym of syms) {
    try {
      const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=1d&range=15d`, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
      });
      if (!r.ok) continue;
      const j = await r.json();
      const res = j?.chart?.result?.[0];
      const vols: number[] = (res?.indicators?.quote?.[0]?.volume || []).filter((v: any) => typeof v === 'number' && v > 0);
      if (vols.length < 3) continue;
      const latestVol = vols[vols.length - 1];
      const prevVols = vols.slice(0, -1);
      const avgVol = prevVols.reduce((a, b) => a + b, 0) / prevVols.length;
      const ratio = avgVol > 0 ? Number((latestVol / avgVol).toFixed(2)) : 1;
      results.push({ symbol: sym, latestVolume: latestVol, avgVolume: Math.round(avgVol), ratio, anomalous: ratio >= 2 });
    } catch {}
  }
  return results;
}

/** #24: Detector de menciones externas de Copper Giant, Ian Harris y sector Cobre en Google News RSS */
export async function searchExternalMentions() {
  const feeds = [
    {
      category: 'copperGiant',
      label: 'Copper Giant / Mocoa',
      url: 'https://news.google.com/rss/search?q=%22Copper+Giant%22+OR+%22Mocoa+copper%22+OR+CGNT&hl=en-US&gl=US&ceid=US:en',
    },
    {
      category: 'ianHarris',
      label: 'Ian Harris',
      url: 'https://news.google.com/rss/search?q=%22Ian+Harris%22+(copper+OR+%22Copper+Giant%22+OR+mining+OR+Mocoa)&hl=en-US&gl=US&ceid=US:en',
    },
    {
      category: 'copperSector',
      label: 'Mercado del Cobre',
      url: 'https://news.google.com/rss/search?q=(%22copper+price%22+OR+%22copper+market%22+OR+%22copper+mining%22)+when%3A2d&hl=en-US&gl=US&ceid=US:en',
    },
    {
      category: 'copperGiant',
      label: 'Veta Madre Review',
      url: 'https://news.google.com/rss/search?q=site%3Avetamadrereview.com+%22Copper+Giant%22+OR+%22Mocoa%22&hl=en-US&gl=US&ceid=US:en',
    },
  ];

  try {
    const responses = await Promise.all(
      feeds.map(async (f) => {
        const xml = await fetch(f.url, { headers: { 'User-Agent': 'Mozilla/5.0' }, cache: 'no-store' })
          .then((r) => (r.ok ? r.text() : ''))
          .catch(() => '');
        return { ...f, xml };
      })
    );

    const seen = new Set<string>();
    const mentions: Array<{ category: string; label: string; title: string; link: string; pubDate: string }> = [];

    for (const feed of responses) {
      for (const m of Array.from(feed.xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)).slice(0, 4)) {
        const block = m[1];
        const title = (
          block.match(/<title><!\[CDATA\[([\s\S]*?)\]\]><\/title>/i)?.[1] ||
          block.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ||
          ''
        ).trim();
        const link = (block.match(/<link>([\s\S]*?)<\/link>/i)?.[1] || '').trim();
        const pubDate = (block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1] || '').trim();
        const dedupKey = (link || title).toLowerCase();
        if (!title || seen.has(dedupKey)) continue;
        seen.add(dedupKey);
        mentions.push({ category: feed.category, label: feed.label, title, link, pubDate });
      }
    }

    return { ok: true, count: mentions.length, mentions };
  } catch (e: any) {
    return { ok: false, error: e?.message, mentions: [] };
  }
}

/** #30: Reporte semanal de uso de agentes */
export async function getAgentUsageStats(days = 7) {
  const since = new Date(Date.now() - Math.max(1, days) * 24 * 60 * 60 * 1000);
  const logs = await prisma.systemAuditLog.findMany({
    where: { createdAt: { gte: since } },
    select: { action: true, createdAt: true },
  });
  const byAction: Record<string, number> = {};
  for (const l of logs) {
    byAction[l.action] = (byAction[l.action] || 0) + 1;
  }
  return {
    days,
    totalEvents: logs.length,
    slackQueries: byAction['SLACK_QUERY'] || 0,
    batchImports: byAction['SLACK_BATCH_LEADS_IMPORT'] || 0,
    remotePatches: byAction['REMOTE_GITHUB_PATCH'] || 0,
    deploys: byAction['REMOTE_DEPLOY_TRIGGER'] || 0,
    topActions: Object.entries(byAction).sort((a, b) => b[1] - a[1]).slice(0, 8),
  };
}
