import { Honcho } from '@honcho-ai/sdk';
import { prisma } from '@/lib/prisma';
import { COPPER_GIANT_TENANT_ID } from '@/lib/auth';
import {
  getSlackThreadContext,
  type SlackThreadContext,
  updateSlackThreadContext,
} from '@/lib/slack-intelligence';

let honchoClient: Honcho | null = null;

function getHonchoClient(): Honcho | null {
  const apiKey = process.env.HONCHO_API_KEY?.trim();
  if (!apiKey) return null;
  if (honchoClient) return honchoClient;

  honchoClient = new Honcho({
    apiKey,
    workspaceId: process.env.HONCHO_WORKSPACE_ID?.trim() || 'copper-giant-olimpo',
    ...(process.env.HONCHO_BASE_URL?.trim() ? { baseURL: process.env.HONCHO_BASE_URL.trim() } : {}),
    timeout: 6000,
    maxRetries: 1,
  });
  return honchoClient;
}

export function isHonchoConfigured(): boolean {
  return Boolean(process.env.HONCHO_API_KEY?.trim());
}

function sanitizeHonchoId(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 60);
}

function buildUserPeerId(slackUserId?: string, userName?: string): string {
  if (slackUserId) return sanitizeHonchoId(`slack_${slackUserId}`);
  if (userName) return sanitizeHonchoId(`user_${userName}`);
  return 'slack_guest';
}

function buildSessionId(channel: string, threadTs: string): string {
  return sanitizeHonchoId(`slack_${channel}_${threadTs}`);
}

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([
    promise,
    new Promise<null>((resolve) => setTimeout(() => resolve(null), ms)),
  ]);
}

async function loadPersistedThreadContext(channel: string, threadTs: string): Promise<SlackThreadContext | null> {
  const inMem = getSlackThreadContext(channel, threadTs);
  if (inMem) return inMem;

  try {
    const key = `${channel}:${threadTs}`;
    const row = await prisma.systemAuditLog.findFirst({
      where: {
        tenantId: COPPER_GIANT_TENANT_ID,
        action: 'SLACK_THREAD_CTX',
        description: key,
      },
      orderBy: { createdAt: 'desc' },
    });
    if (!row?.metadata) return null;
    const parsed = typeof row.metadata === 'string' ? JSON.parse(row.metadata) : row.metadata;
    if (parsed && typeof parsed === 'object') {
      return updateSlackThreadContext(channel, threadTs, parsed as Partial<SlackThreadContext>);
    }
  } catch {
    // Ignore DB read issues so Slack response never fails
  }
  return null;
}

async function persistThreadContextToDb(channel: string, threadTs: string, ctx: SlackThreadContext) {
  try {
    const key = `${channel}:${threadTs}`;
    await prisma.systemAuditLog.create({
      data: {
        tenantId: COPPER_GIANT_TENANT_ID,
        action: 'SLACK_THREAD_CTX',
        description: key,
        metadata: JSON.stringify(ctx),
      },
    });
  } catch {
    // Non-blocking persistence
  }
}

export async function getHybridMemoryPromptBlock(params: {
  channel: string;
  threadTs: string;
  slackUserId?: string;
  userName: string;
  userEmail?: string;
  role: string;
}): Promise<string> {
  const blocks: string[] = [];

  // 1. Always-on Postgres + In-Memory Thread Context
  const threadCtx = await loadPersistedThreadContext(params.channel, params.threadTs);
  if (threadCtx) {
    const lines: string[] = [];
    if (threadCtx.activeContact) lines.push(`Contacto activo: ${threadCtx.activeContact}`);
    if (threadCtx.activeCompany) lines.push(`Empresa/Fondo: ${threadCtx.activeCompany}`);
    if (threadCtx.activeCampaignId) lines.push(`Campaña Brevo activa: #${threadCtx.activeCampaignId}`);
    if (threadCtx.activeFiles?.length) lines.push(`Archivos en el hilo: ${threadCtx.activeFiles.join(', ')}`);
    if (threadCtx.recentTools?.length) lines.push(`Acciones previas: ${threadCtx.recentTools.join(', ')}`);
    if (threadCtx.lastSummary) lines.push(`Último resultado: ${threadCtx.lastSummary}`);
    if (lines.length > 0) {
      blocks.push(`[CONTEXTO PERSISTENTE DEL HILO]:\n• ${lines.join('\n• ')}`);
    }
  }

  // 2. Honcho AI Reasoning & Peer Representation (when HONCHO_API_KEY is set)
  const honcho = getHonchoClient();
  if (honcho) {
    try {
      const peerId = buildUserPeerId(params.slackUserId, params.userName);
      const sessionId = buildSessionId(params.channel, params.threadTs);

      const res = await withTimeout(
        (async () => {
          const [userPeer, olimpoPeer, session] = await Promise.all([
            honcho.peer(peerId, {
              metadata: {
                name: params.userName,
                ...(params.userEmail ? { email: params.userEmail } : {}),
                crmRole: params.role,
              },
            }),
            honcho.peer('olimpo', { configuration: { observeMe: false } }),
            honcho.session(sessionId),
          ]);
          await session.addPeers([userPeer, olimpoPeer]).catch(() => {});
          const ctx = await session.context({
            peerPerspective: olimpoPeer.id,
            peerTarget: userPeer.id,
            limitToSession: false,
            summary: true,
          });
          return ctx;
        })(),
        1800
      );

      if (res) {
        const honchoLines: string[] = [];
        if (res.peerRepresentation) {
          honchoLines.push(`Perfil y preferencias de ${params.userName}: ${res.peerRepresentation}`);
        }
        if (res.peerCard?.length) {
          honchoLines.push(`Datos clave de ${params.userName}: ${res.peerCard.join(' | ')}`);
        }
        if (res.summary?.content) {
          honchoLines.push(`Resumen Honcho de la sesión: ${res.summary.content}`);
        }
        if (honchoLines.length > 0) {
          blocks.push(`[MEMORIA HONCHO — MODELO DE USUARIO Y SESIÓN]:\n• ${honchoLines.join('\n• ')}`);
        }
      }
    } catch {
      // Never block Slack response if Honcho times out
    }
  }

  return blocks.length > 0 ? `\n${blocks.join('\n\n')}\n` : '';
}

export async function recordTurnToHybridMemory(params: {
  channel: string;
  threadTs: string;
  slackUserId?: string;
  userName: string;
  userText: string;
  assistantText: string;
  threadPatch: Partial<SlackThreadContext>;
  alsoFeedIanPeer?: boolean;
}) {
  const nextCtx = updateSlackThreadContext(params.channel, params.threadTs, params.threadPatch);
  await persistThreadContextToDb(params.channel, params.threadTs, nextCtx);

  const honcho = getHonchoClient();
  if (!honcho) return;

  try {
    const peerId = buildUserPeerId(params.slackUserId, params.userName);
    const sessionId = buildSessionId(params.channel, params.threadTs);
    const [userPeer, olimpoPeer, session] = await Promise.all([
      honcho.peer(peerId),
      honcho.peer('olimpo', { configuration: { observeMe: false } }),
      honcho.session(sessionId),
    ]);
    await session.addPeers([userPeer, olimpoPeer]).catch(() => {});
    const msgs = [];
    if (params.userText?.trim()) msgs.push(userPeer.message(params.userText.trim().slice(0, 4000)));
    if (params.assistantText?.trim()) msgs.push(olimpoPeer.message(params.assistantText.trim().slice(0, 4000)));
    if (msgs.length > 0) {
      await session.addMessages(msgs);
    }

    if (params.alsoFeedIanPeer && params.userText?.trim()) {
      const ianPeer = await honcho.peer('ian_harris');
      const mioFeedSession = await honcho.session('mio_olimpo_ian_sync');
      await mioFeedSession.addPeers([ianPeer, olimpoPeer]).catch(() => {});
      await mioFeedSession.addMessages([
        ianPeer.message(`[Aprendido vía MIO]: ${params.userText.trim().slice(0, 3500)}`),
        olimpoPeer.message(`[Olimpo respondió a MIO]: ${(params.assistantText || 'Recibido.').trim().slice(0, 2000)}`),
      ]);
    }
  } catch {
    // Non-blocking background ingest
  }
}

export async function queryHonchoPeerMemory(params: {
  slackUserId?: string;
  userName: string;
  question: string;
}): Promise<{ ok: boolean; answer?: string; representation?: string; note?: string }> {
  const honcho = getHonchoClient();
  if (!honcho) {
    return { ok: false, note: 'HONCHO_API_KEY no configurada.' };
  }
  try {
    const peerId = buildUserPeerId(params.slackUserId, params.userName);
    const peer = await honcho.peer(peerId);
    const [chatRes, ctxRes] = await Promise.all([
      withTimeout(peer.chat(params.question), 4000),
      withTimeout(peer.context({ target: peerId }), 2500),
    ]);
    return {
      ok: true,
      answer: (chatRes as any)?.content || undefined,
      representation: (ctxRes as any)?.representation || undefined,
    };
  } catch (err: any) {
    return { ok: false, note: err?.message || 'Error consultando Honcho' };
  }
}
