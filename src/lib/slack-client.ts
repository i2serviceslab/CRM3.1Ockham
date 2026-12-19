import crypto from 'crypto';

const SLACK_API_BASE = 'https://slack.com/api';
const userInfoCache = new Map<string, { name: string; email?: string; realName?: string }>();

export const SLACK_CHANNELS = {
  team: () => process.env.SLACK_TEAM_CHANNEL_ID || 'C0CSDUR2RB4',     // #olimpo-equipo
  alerts: () => process.env.SLACK_ALERTS_CHANNEL_ID || 'C0CS8RU2L5T', // #alertas-argus
  leads: () => process.env.SLACK_LEADS_CHANNEL_ID || 'C0CS8RZLF6Z',   // #crm-leads
  music: () => process.env.SLACK_MUSIC_CHANNEL_ID || 'C0CS8R9PYCB',   // #musica-y-vibe
  social: () => process.env.SLACK_SOCIAL_CHANNEL_ID || 'C0CT92RU8AU', // #ia-contenido-social
  seo: () => process.env.SLACK_SEO_CHANNEL_ID || 'C0CSDAPA8RM',       // #seo-radar
  irReleases: () => process.env.SLACK_IR_CHANNEL_ID || 'C0CSWE48VRQ', // #ir-releases-y-deck
  roadshows: () => process.env.SLACK_ROADSHOWS_CHANNEL_ID || 'C0CSQD29BDH', // #roadshows-y-agenda
  directory: () => process.env.SLACK_DIRECTORY_CHANNEL_ID || 'C0CRZ9PBNB1', // #directorio-ir
  zeus: () => process.env.SLACK_ZEUS_CHANNEL_ID || 'C0CTRDURXBJ',          // #zeus-ian-doctrina (privado)
  apolloImages: () => process.env.SLACK_APOLLO_IMAGES_CHANNEL_ID || 'C0CT9U27NR0', // #apollo-imagenes
  apolloVideo: () => process.env.SLACK_APOLLO_VIDEO_CHANNEL_ID || 'C0CT3SZ52CB',   // #apollo-video
  mailing: () => process.env.SLACK_MAILING_CHANNEL_ID || 'C0CTF1CF77V',           // #mailing-blast-brevo
  minutes: () => process.env.SLACK_MINUTES_CHANNEL_ID || 'C0CTSPN738T',           // #minutas-y-audios
  mio: () => process.env.SLACK_MIO_CHANNEL_ID || 'C0CU1GSC814',                   // #mio-olimpo (privado: MIO <-> Olimpo)
};

export function isSlackConfigured(): boolean {
  return Boolean(process.env.SLACK_BOT_TOKEN);
}

/**
 * Verifies Slack webhook authenticity using HMAC-SHA256 (X-Slack-Signature).
 * When SLACK_SIGNING_SECRET is not set, allows requests only if not enforced.
 */
export function verifySlackSignature(
  rawBody: string,
  timestampHeader: string | null,
  signatureHeader: string | null
): boolean {
  const signingSecret = process.env.SLACK_SIGNING_SECRET;
  if (!signingSecret) return true;
  if (!timestampHeader || !signatureHeader) return false;

  const ts = parseInt(timestampHeader, 10);
  if (!Number.isFinite(ts) || Math.abs(Math.floor(Date.now() / 1000) - ts) > 60 * 5) {
    return false;
  }

  const baseString = `v0:${timestampHeader}:${rawBody}`;
  const hmac = crypto.createHmac('sha256', signingSecret).update(baseString).digest('hex');
  const expected = `v0=${hmac}`;

  try {
    return crypto.timingSafeEqual(Buffer.from(expected, 'utf8'), Buffer.from(signatureHeader, 'utf8'));
  } catch {
    return false;
  }
}

export async function getSlackUserInfo(userId?: string): Promise<{ name: string; email?: string; realName?: string }> {
  if (!userId) return { name: 'Usuario Slack' };
  const cached = userInfoCache.get(userId);
  if (cached) return cached;

  const token = process.env.SLACK_BOT_TOKEN;
  if (!token) return { name: userId };

  try {
    const res = await fetch(`${SLACK_API_BASE}/users.info?user=${encodeURIComponent(userId)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const data = await res.json();
    const info = {
      name: data?.user?.profile?.display_name || data?.user?.real_name || data?.user?.name || userId,
      email: data?.user?.profile?.email || undefined,
      realName: data?.user?.real_name || undefined,
    };
    userInfoCache.set(userId, info);
    return info;
  } catch {
    return { name: userId };
  }
}

export async function getSlackUserName(userId?: string): Promise<string> {
  const info = await getSlackUserInfo(userId);
  return info.name;
}

export async function postSlackMessage(params: {
  channel: string;
  text: string;
  threadTs?: string;
  blocks?: any[];
  username?: string;
  iconEmoji?: string;
}): Promise<{ ok: boolean; ts?: string; error?: string }> {
  const token = process.env.SLACK_BOT_TOKEN;
  if (!token) {
    return { ok: false, error: 'SLACK_BOT_TOKEN not configured' };
  }

  try {
    const res = await fetch(`${SLACK_API_BASE}/chat.postMessage`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        channel: params.channel,
        text: params.text,
        unfurl_links: true,
        unfurl_media: true,
        ...(params.threadTs ? { thread_ts: params.threadTs } : {}),
        ...(params.blocks ? { blocks: params.blocks } : {}),
        ...(params.username ? { username: params.username } : {}),
        ...(params.iconEmoji ? { icon_emoji: params.iconEmoji } : {}),
      }),
    });
    const data = await res.json();
    return { ok: Boolean(data?.ok), ts: data?.ts, error: data?.error };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Slack API request failed' };
  }
}

export async function updateSlackMessage(params: {
  channel: string;
  ts: string;
  text: string;
  blocks?: any[];
}): Promise<{ ok: boolean; ts?: string; error?: string }> {
  const token = process.env.SLACK_BOT_TOKEN;
  if (!token) return { ok: false, error: 'SLACK_BOT_TOKEN not configured' };

  try {
    const res = await fetch(`${SLACK_API_BASE}/chat.update`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        channel: params.channel,
        ts: params.ts,
        text: params.text,
        ...(params.blocks ? { blocks: params.blocks } : {}),
      }),
    });
    const data = await res.json();
    return { ok: Boolean(data?.ok), ts: data?.ts, error: data?.error };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Slack chat.update failed' };
  }
}

export async function addSlackReaction(params: {
  channel: string;
  timestamp: string;
  name: string;
}): Promise<{ ok: boolean; error?: string }> {
  const token = process.env.SLACK_BOT_TOKEN;
  if (!token) return { ok: false, error: 'SLACK_BOT_TOKEN not configured' };

  try {
    const res = await fetch(`${SLACK_API_BASE}/reactions.add`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(params),
    });
    const data = await res.json();
    return { ok: Boolean(data?.ok || data?.error === 'already_reacted'), error: data?.error };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Reaction failed' };
  }
}

export async function removeSlackReaction(params: {
  channel: string;
  timestamp: string;
  name: string;
}): Promise<{ ok: boolean }> {
  const token = process.env.SLACK_BOT_TOKEN;
  if (!token) return { ok: false };
  try {
    const res = await fetch(`${SLACK_API_BASE}/reactions.remove`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(params),
    });
    const data = await res.json();
    return { ok: Boolean(data?.ok) };
  } catch {
    return { ok: false };
  }
}

export async function fetchSlackMessage(channel: string, ts: string): Promise<{ text: string; user?: string } | null> {
  const token = process.env.SLACK_BOT_TOKEN;
  if (!token) return null;

  try {
    const res = await fetch(
      `${SLACK_API_BASE}/conversations.history?channel=${encodeURIComponent(channel)}&latest=${encodeURIComponent(ts)}&inclusive=true&limit=1`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    const data = await res.json();
    const msg = data?.messages?.[0];
    if (msg?.text) return { text: String(msg.text), user: msg.user };

    const repRes = await fetch(
      `${SLACK_API_BASE}/conversations.replies?channel=${encodeURIComponent(channel)}&ts=${encodeURIComponent(ts)}&limit=1`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    const repData = await repRes.json();
    const repMsg = repData?.messages?.[0];
    if (repMsg?.text) return { text: String(repMsg.text), user: repMsg.user };
    return null;
  } catch {
    return null;
  }
}

export async function fetchSlackThreadHistory(
  channel: string,
  threadTs: string,
  limit = 12
): Promise<Array<{ text: string; isBot: boolean; ts: string }>> {
  const token = process.env.SLACK_BOT_TOKEN;
  if (!token || !channel || !threadTs) return [];

  try {
    const res = await fetch(
      `${SLACK_API_BASE}/conversations.replies?channel=${encodeURIComponent(channel)}&ts=${encodeURIComponent(threadTs)}&limit=${limit}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    const data = await res.json();
    if (!data?.ok || !Array.isArray(data?.messages)) return [];
    return data.messages
      .filter((m: any) => m?.text)
      .map((m: any) => ({
        text: String(m.text).replace(/<@[A-Z0-9]+>/g, '').trim(),
        isBot: Boolean(m.bot_id || m.subtype === 'bot_message'),
        ts: String(m.ts || ''),
      }));
  } catch {
    return [];
  }
}

export async function fetchSlackThreadFiles(channel: string, threadTs: string): Promise<any[]> {
  const token = process.env.SLACK_BOT_TOKEN;
  if (!token || !channel || !threadTs) return [];
  try {
    const res = await fetch(
      `${SLACK_API_BASE}/conversations.replies?channel=${encodeURIComponent(channel)}&ts=${encodeURIComponent(threadTs)}&limit=10`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    const data = await res.json();
    if (!data?.ok || !Array.isArray(data?.messages)) return [];
    const files: any[] = [];
    for (const m of data.messages) {
      if (Array.isArray(m?.files)) files.push(...m.files);
    }
    return files;
  } catch {
    return [];
  }
}

export async function downloadSlackFile(urlPrivateDownload: string): Promise<Buffer | null> {
  const token = process.env.SLACK_BOT_TOKEN;
  if (!token || !urlPrivateDownload) return null;

  try {
    const res = await fetch(urlPrivateDownload, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return null;
    const arrayBuf = await res.arrayBuffer();
    return Buffer.from(arrayBuf);
  } catch {
    return null;
  }
}

export async function uploadSlackFile(params: {
  channel: string;
  threadTs?: string;
  filename: string;
  contentBuffer: Buffer;
  title?: string;
  initialComment?: string;
}): Promise<{ ok: boolean; error?: string }> {
  const token = process.env.SLACK_BOT_TOKEN;
  if (!token) return { ok: false, error: 'SLACK_BOT_TOKEN not configured' };

  try {
    const step1 = await fetch(`${SLACK_API_BASE}/files.getUploadURLExternal`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8',
        Authorization: `Bearer ${token}`,
      },
      body: new URLSearchParams({
        filename: params.filename,
        length: String(params.contentBuffer.length),
      }),
    });
    const s1Data = await step1.json();
    if (!s1Data?.ok || !s1Data?.upload_url || !s1Data?.file_id) {
      return { ok: false, error: s1Data?.error || 'getUploadURLExternal failed' };
    }

    const step2 = await fetch(s1Data.upload_url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: new Uint8Array(params.contentBuffer),
    });
    if (!step2.ok) {
      return { ok: false, error: `File binary upload HTTP ${step2.status}` };
    }

    const step3 = await fetch(`${SLACK_API_BASE}/files.completeUploadExternal`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        files: [{ id: s1Data.file_id, title: params.title || params.filename }],
        channel_id: params.channel,
        ...(params.threadTs ? { thread_ts: params.threadTs } : {}),
        ...(params.initialComment ? { initial_comment: params.initialComment } : {}),
      }),
    });
    const s3Data = await step3.json();
    return { ok: Boolean(s3Data?.ok), error: s3Data?.error };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'uploadSlackFile failed' };
  }
}

export async function notifySlackLeads(text: string): Promise<void> {
  if (!isSlackConfigured()) return;
  await postSlackMessage({ channel: SLACK_CHANNELS.leads(), text }).catch(() => {});
}

export async function notifySlackArgus(text: string): Promise<void> {
  if (!isSlackConfigured()) return;
  await postSlackMessage({ channel: SLACK_CHANNELS.alerts(), text }).catch(() => {});
}
