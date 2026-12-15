import { prisma } from '@/lib/prisma';
import { COPPER_GIANT_TENANT_ID } from '@/lib/auth';

export async function ensureDoctrineFolder() {
  let folder = await prisma.mediaFolder.findFirst({ where: { name: 'Doctrina Olimpo' } });
  if (!folder) {
    folder = await prisma.mediaFolder.create({
      data: { name: 'Doctrina Olimpo', color: '#FF002C', isSystem: true, tenantId: COPPER_GIANT_TENANT_ID },
    });
  }
  return folder;
}

export async function saveZeusDoctrine(params: {
  title: string;
  rule: string;
  category?: string;
  author?: string;
}) {
  const folder = await ensureDoctrineFolder();
  const cleanTitle = String(params.title || 'Directriz Zeus').trim().slice(0, 90);
  const cleanRule = String(params.rule || '').trim().slice(0, 1500);
  const category = String(params.category || 'Doctrina CEO (Zeus)').trim().slice(0, 60);
  const fileName = `Zeus_${new Date().toISOString().slice(0, 10)}_${cleanTitle.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 40)}.md`;

  const created = await prisma.mediaFile.create({
    data: {
      tenantId: COPPER_GIANT_TENANT_ID,
      folderId: folder.id,
      name: fileName,
      originalName: cleanTitle,
      url: '',
      mimeType: 'text/markdown',
      size: Buffer.byteLength(cleanRule, 'utf8'),
      aiCategory: category,
      aiSummary: cleanRule,
    },
  });

  await prisma.systemAuditLog.create({
    data: {
      tenantId: COPPER_GIANT_TENANT_ID,
      action: 'ZEUS_DOCTRINE_SAVED',
      description: `[${params.author || 'Zeus'}] ${cleanTitle}: ${cleanRule.slice(0, 220)}`,
      metadata: JSON.stringify({ fileId: created.id, category }),
    },
  }).catch(() => {});

  return {
    ok: true,
    id: created.id,
    title: cleanTitle,
    category,
    rule: cleanRule,
  };
}

export async function listZeusDoctrines(limit = 20) {
  const folder = await prisma.mediaFolder.findFirst({ where: { name: 'Doctrina Olimpo' } });
  if (!folder) return [];
  return prisma.mediaFile.findMany({
    where: { folderId: folder.id },
    orderBy: { createdAt: 'desc' },
    take: limit,
    select: { id: true, originalName: true, name: true, aiCategory: true, aiSummary: true, createdAt: true },
  });
}

export async function getActiveZeusDoctrinesBlock(): Promise<string> {
  try {
    const docs = await listZeusDoctrines(18);
    if (!docs.length) return '';
    const lines = docs
      .filter((d) => d.aiSummary)
      .map((d) => `• [${d.aiCategory || 'Doctrina'}] ${d.originalName || d.name}: ${d.aiSummary}`);
    if (!lines.length) return '';
    return `\n[DOCTRINA Y DIRECTRICES ACTIVAS DE ZEUS / IAN HARRIS (OBLIGATORIAS PARA TODOS LOS AGENTES)]\n${lines.join('\n')}\n`;
  } catch {
    return '';
  }
}

export async function reviewRecentAgentActivity(hours = 24) {
  const since = new Date(Date.now() - Math.max(1, hours) * 60 * 60 * 1000);
  const logs = await prisma.systemAuditLog.findMany({
    where: { createdAt: { gte: since } },
    orderBy: { createdAt: 'desc' },
    take: 40,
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
