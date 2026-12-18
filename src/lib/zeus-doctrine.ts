import { prisma } from '@/lib/prisma';
import { COPPER_GIANT_TENANT_ID } from '@/lib/auth';
import { getCopperFactsSSOT } from '@/lib/copper-facts';
import { postSlackMessage, SLACK_CHANNELS } from '@/lib/slack-client';

export type DoctrineCategory =
  | 'RED_LINE'
  | 'INVESTOR_SCORING'
  | 'IAN_VOICE'
  | 'DECISION_RULE'
  | 'MIO_SYNC'
  | 'GENERAL';

export async function ensureDoctrineFolder() {
  let folder = await prisma.mediaFolder.findFirst({ where: { name: 'Doctrina Olimpo' } });
  if (!folder) {
    folder = await prisma.mediaFolder.create({
      data: { name: 'Doctrina Olimpo', color: '#FF002C', tenantId: COPPER_GIANT_TENANT_ID },
    });
  }
  return folder;
}

export async function saveZeusDoctrine(params: {
  title: string;
  rule: string;
  category?: string;
  author?: string;
  expiresAtIso?: string;
}) {
  const folder = await ensureDoctrineFolder();
  const cleanTitle = String(params.title || 'Directriz Zeus').trim().slice(0, 90);
  const cleanRule = String(params.rule || '').trim().slice(0, 1500);
  const category = String(params.category || 'GENERAL').trim().slice(0, 60);
  const expTag = params.expiresAtIso ? ` [Vence: ${params.expiresAtIso.slice(0, 10)}]` : '';
  const summaryWithMeta = `${cleanRule}${expTag}`.slice(0, 1550);
  const fileName = `Zeus_${new Date().toISOString().slice(0, 10)}_${cleanTitle.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 40)}.md`;

  const created = await prisma.mediaFile.create({
    data: {
      tenantId: COPPER_GIANT_TENANT_ID,
      folderId: folder.id,
      name: fileName,
      originalName: cleanTitle,
      url: '',
      mimeType: 'text/markdown',
      size: Buffer.byteLength(summaryWithMeta, 'utf8'),
      aiCategory: category,
      aiSummary: summaryWithMeta,
    },
  });

  await prisma.systemAuditLog.create({
    data: {
      tenantId: COPPER_GIANT_TENANT_ID,
      action: 'ZEUS_DOCTRINE_SAVED',
      description: `[${params.author || 'Zeus'}][${category}] ${cleanTitle}: ${cleanRule.slice(0, 200)}`,
      metadata: JSON.stringify({ fileId: created.id, category, expiresAtIso: params.expiresAtIso || null }),
    },
  }).catch(() => {});

  return {
    ok: true,
    id: created.id,
    title: cleanTitle,
    category,
    rule: summaryWithMeta,
  };
}

export async function archiveZeusDoctrine(idOrTitle: string, author = 'Zeus') {
  const folder = await prisma.mediaFolder.findFirst({ where: { name: 'Doctrina Olimpo' } });
  if (!folder) return { ok: false, error: 'No existe carpeta Doctrina Olimpo.' };
  const q = String(idOrTitle || '').trim();
  const doc = await prisma.mediaFile.findFirst({
    where: {
      folderId: folder.id,
      OR: [{ id: q }, { originalName: { contains: q } }, { name: { contains: q } }],
    },
  });
  if (!doc) return { ok: false, error: `No encontré ninguna doctrina con "${q}".` };

  await prisma.mediaFile.delete({ where: { id: doc.id } });
  await prisma.systemAuditLog.create({
    data: {
      tenantId: COPPER_GIANT_TENANT_ID,
      action: 'ZEUS_DOCTRINE_ARCHIVED',
      description: `[${author}] Archivó directriz "${doc.originalName || doc.name}"`,
    },
  }).catch(() => {});

  return { ok: true, archivedId: doc.id, title: doc.originalName || doc.name };
}

let dec2026Seeded = false;

const DEC_2026_OVERRIDES = [
  {
    category: 'RED_LINE',
    title: 'Optics de Roadshow y Gasto (Ian Harris)',
    rule: 'NUNCA publicar en redes listas de ciudades visitadas ni roadtrips de lujo cuando la acción esté caída. Ian lo prohibió explícitamente: "It looks like we are spending a lot of money while share price is down 50%". Enfocar siempre en el proyecto Mocoa y en cómo se reduce el riesgo de mercado y de Colombia.',
  },
  {
    category: 'RED_LINE',
    title: 'Filtro de Relevancia CGNT (Cero relleno minero)',
    rule: 'NUNCA usar estadísticas genéricas de formalización o titulación de pequeña minería como argumento de Copper Giant ("No necesitamos títulos. No estamos formalizando"). Todo mensaje debe conectar con licenciamiento ambiental (ANLA), consulta previa, Mocoa (cobre-molibdeno formal sin minería ilegal de oro) y re-rating institucional.',
  },
  {
    category: 'IAN_VOICE',
    title: 'Estilo Show Dont Hype (Mio + Ian Dic 2026)',
    rule: 'Tono directo, bilingüe (EN/ES), cero adjetivos inflados y cero relleno. Principio rector del MD 2026-12-22: diseñar cada pieza para que un accionista la reenvíe diciendo "Look who is standing next to the Vice-President and what he is asking them" sin que el texto lo diga explícitamente. Etiquetar siempre a las personas en fotos/videos.',
  },
  {
    category: 'DECISION_RULE',
    title: 'Narrativa Vigente Día D / Plan de Destrabe (Override Dic 2026)',
    rule: 'La narrativa oficial vigente que sobrescribe borradores previos se basa en Día D (15 Dic 2026): (1) Decreto 1851 en vigor: licencia ambiental y consulta previa en paralelo (~50% menos tiempo); (2) Check IA de ANLA desde ene 2027 (-70% requerimientos); (3) Proyecto de decreto ventanilla única 15 días hábiles (comentarios hasta 26 Dic); (4) Mocoa: consulta previa verificada entregada el 27 Nov 2026, EIA planeado para 2027.',
  },
  {
    category: 'RED_LINE',
    title: 'Compliance NI 43-101 en Clips y Copy',
    rule: 'Cortar clips de video antes de mencionar cifras de recursos si no llevan el disclaimer/contexto NI 43-101 completo (regla explícita MD 2026-12-16: "Stop the cut before she gives the resource figure"). Verificar ortografía de Mocoa/CGNT y exactitud de fuentes antes de publicar.',
  },
  {
    category: 'MIO_SYNC',
    title: 'Plan Editorial Newsletter 22 Dic 2026',
    rule: 'Siguiente newsletter (22 Dic 2026): "Colombia\'s Vice-President had a question for Copper Giant" centrado en la pregunta del VP Restrepo ("What is needed to accelerate that project?"), 5 empresas en la mesa (Drummond, Sacyr, Collective Mining, PINE Orinoquía, Copper Giant) y cita verbatim de Thyana Álvarez Claro.',
  },
];

async function ensureDec2026DoctrinesSeeded(folderId: string) {
  if (dec2026Seeded) return;
  dec2026Seeded = true;
  try {
    const existing = await prisma.mediaFile.findMany({
      where: { folderId },
      select: { originalName: true },
    });
    const existingTitles = new Set(existing.map((e) => String(e.originalName || '').trim().toLowerCase()));
    for (const d of DEC_2026_OVERRIDES) {
      if (existingTitles.has(d.title.toLowerCase())) continue;
      const fileName = `Zeus_2026-12_${d.title.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 40)}.md`;
      await prisma.mediaFile.create({
        data: {
          tenantId: COPPER_GIANT_TENANT_ID,
          folderId,
          name: fileName,
          originalName: d.title,
          url: '',
          mimeType: 'text/markdown',
          size: Buffer.byteLength(d.rule, 'utf8'),
          aiCategory: d.category,
          aiSummary: d.rule,
        },
      });
    }
  } catch {
    dec2026Seeded = false;
  }
}

export async function listZeusDoctrines(limit = 25) {
  const folder = await prisma.mediaFolder.findFirst({ where: { name: 'Doctrina Olimpo' } });
  if (!folder) return [];
  await ensureDec2026DoctrinesSeeded(folder.id);
  const docs = await prisma.mediaFile.findMany({
    where: { folderId: folder.id },
    orderBy: { createdAt: 'desc' },
    take: limit,
    select: { id: true, originalName: true, name: true, aiCategory: true, aiSummary: true, createdAt: true },
  });
  const today = new Date().toISOString().slice(0, 10);
  return docs.map((d) => {
    const expMatch = String(d.aiSummary || '').match(/\[Vence:\s*(\d{4}-\d{2}-\d{2})\]/);
    const expired = Boolean(expMatch && expMatch[1] < today);
    return { ...d, expired, expiresOn: expMatch?.[1] || null };
  });
}

export async function getActiveZeusDoctrinesBlock(): Promise<string> {
  try {
    const docs = await listZeusDoctrines(24);
    const active = docs.filter((d) => d.aiSummary && !d.expired);
    if (!active.length) return '';
    const lines = active.map((d) => `• [${d.aiCategory || 'GENERAL'}] ${d.originalName || d.name}: ${d.aiSummary}`);
    return `\n[DOCTRINA Y DIRECTRICES ACTIVAS DE ZEUS / IAN HARRIS (OBLIGATORIAS PARA TODOS LOS AGENTES)]\n${lines.join('\n')}\n`;
  } catch {
    return '';
  }
}

export async function checkRedLines(content: string): Promise<{ blocked: boolean; reasons: string[] }> {
  const text = String(content || '');
  const reasons: string[] = [];

  // Hard NI 43-101 pre-PEA safeguard
  if (/\b(npv|irr|capex|payback)\s*[:=]?\s*\$?\d+/i.test(text)) {
    reasons.push('Contiene cifras económicas proyectadas (NPV/IRR/Capex) no permitidas antes del PEA Q4 2026.');
  }

  // Dynamic RED_LINE rules stored by Zeus
  const docs = await listZeusDoctrines(25);
  const redLines = docs.filter((d) => !d.expired && String(d.aiCategory || '').toUpperCase().includes('RED_LINE'));
  for (const rl of redLines) {
    const keywords = String(rl.aiSummary || '')
      .match(/"([^"]+)"/g)
      ?.map((s) => s.replace(/"/g, '').toLowerCase()) || [];
    for (const kw of keywords) {
      if (kw.length >= 3 && text.toLowerCase().includes(kw)) {
        reasons.push(`Viola Línea Roja "${rl.originalName}": contiene "${kw}".`);
      }
    }
  }

  return { blocked: reasons.length > 0, reasons };
}

export async function reportDeviationToZeus(source: string, detail: string) {
  await prisma.systemAuditLog.create({
    data: {
      tenantId: COPPER_GIANT_TENANT_ID,
      action: 'ZEUS_DEVIATION_ALERT',
      description: `[${source}] ${detail.slice(0, 300)}`,
    },
  }).catch(() => {});

  return postSlackMessage({
    channel: SLACK_CHANNELS.zeus(),
    text: `🚨 *Alerta de Desviación en Tiempo Real (Veeduría Zeus)*\n• *Origen:* ${source}\n• *Detalle:* ${detail}\n\n_Ian / Carvajal: ¿desean ajustar una directriz o corregir este criterio?_\n_Intervención: ⚡ Zeus_`,
    username: 'Zeus · Dirección Estratégica',
    iconEmoji: ':zap:',
  }).catch(() => ({ ok: false }));
}

export async function reviewRecentAgentActivity(hours = 24) {
  const since = new Date(Date.now() - Math.max(1, hours) * 60 * 60 * 1000);
  const logs = await prisma.systemAuditLog.findMany({
    where: { createdAt: { gte: since } },
    orderBy: { createdAt: 'desc' },
    take: 50,
    select: { action: true, description: true, createdAt: true },
  });
  return {
    sinceIso: since.toISOString(),
    totalEvents: logs.length,
    events: logs.map((l) => ({
      action: l.action,
      description: l.description.slice(0, 220),
      at: l.createdAt.toISOString(),
    })),
  };
}

export async function computeAgentAlignmentScore(days = 7) {
  const since = new Date(Date.now() - Math.max(1, days) * 24 * 60 * 60 * 1000);
  const logs = await prisma.systemAuditLog.findMany({
    where: { createdAt: { gte: since } },
    select: { action: true },
  });
  const total = logs.length;
  const deviations = logs.filter((l) => l.action === 'ZEUS_DEVIATION_ALERT').length;
  const doctrinesLearned = logs.filter((l) => l.action === 'ZEUS_DOCTRINE_SAVED' || l.action === 'SLACK_METHOD_LEARNED').length;
  const score = total === 0 ? 100 : Math.max(50, Math.min(100, Math.round(100 - deviations * 8 + Math.min(5, doctrinesLearned))));
  return { days, totalActions: total, deviations, doctrinesLearned, alignmentScorePct: score };
}

export async function auditEcosystemConsistency() {
  const facts = await getCopperFactsSSOT(true);
  const issues: string[] = [];
  let webStatus = 0;
  let webHasOldMre = false;
  try {
    const res = await fetch('https://coppergiant.com/', { cache: 'no-store' });
    webStatus = res.status;
    const html = await res.text();
    // Check if presentation or key Mocoa figures are reflected cleanly
    if (!html.includes('Mocoa') && !html.includes('CGNT')) {
      issues.push('Home de coppergiant.com no muestra referencias esperadas de Mocoa/CGNT.');
    }
    if (html.includes('Libero Copper') && !html.includes('Copper Giant')) {
      webHasOldMre = true;
      issues.push('Se detectó referencia antigua de Libero Copper sin Copper Giant.');
    }
  } catch (e: any) {
    issues.push(`No se pudo consultar coppergiant.com: ${e?.message}`);
  }

  return {
    ok: issues.length === 0,
    ssotVersion: facts.version,
    presentationInfo: facts.company.presentationInfo || 'N/A',
    latestNewsTitle: facts.latestNews?.[0]?.title || 'N/A',
    webStatus,
    webHasOldMre,
    issues,
  };
}
