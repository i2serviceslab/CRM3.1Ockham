import { GoogleGenerativeAI } from '@google/generative-ai';
import { prisma } from '@/lib/prisma';
import { COPPER_GIANT_TENANT_ID } from '@/lib/auth';

const geminiKey = process.env.GEMINI_API_KEY || '';
const genAI = geminiKey ? new GoogleGenerativeAI(geminiKey) : null;

export interface VoiceProfileRecord {
  speakerName: string;
  role?: string;
  slackUserId?: string;
  mimeType: string;
  audioBase64: string;
  vocalNotes: string;
  createdAt: string;
}

export async function listTeamVoiceProfiles(): Promise<Array<Omit<VoiceProfileRecord, 'audioBase64'> & { hasAudioSample: boolean }>> {
  const rows = await prisma.systemAuditLog.findMany({
    where: { tenantId: COPPER_GIANT_TENANT_ID, action: 'TEAM_VOICE_PROFILE' },
    orderBy: { createdAt: 'desc' },
    take: 30,
  });

  const seen = new Set<string>();
  const out: Array<Omit<VoiceProfileRecord, 'audioBase64'> & { hasAudioSample: boolean }> = [];
  for (const r of rows) {
    try {
      const meta = typeof r.metadata === 'string' ? JSON.parse(r.metadata) : (r.metadata as any);
      const name = String(meta?.speakerName || r.description || '').trim();
      if (!name || seen.has(name.toLowerCase())) continue;
      seen.add(name.toLowerCase());
      out.push({
        speakerName: name,
        role: meta?.role || undefined,
        slackUserId: meta?.slackUserId || undefined,
        mimeType: meta?.mimeType || 'audio/mp4',
        vocalNotes: meta?.vocalNotes || '',
        createdAt: meta?.createdAt || r.createdAt.toISOString(),
        hasAudioSample: Boolean(meta?.audioBase64),
      });
    } catch {
      // ignore malformed
    }
  }
  return out;
}

async function loadFullVoiceProfiles(limit = 6): Promise<VoiceProfileRecord[]> {
  const rows = await prisma.systemAuditLog.findMany({
    where: { tenantId: COPPER_GIANT_TENANT_ID, action: 'TEAM_VOICE_PROFILE' },
    orderBy: { createdAt: 'desc' },
    take: 25,
  });

  const seen = new Set<string>();
  const out: VoiceProfileRecord[] = [];
  for (const r of rows) {
    try {
      const meta = typeof r.metadata === 'string' ? JSON.parse(r.metadata) : (r.metadata as any);
      const name = String(meta?.speakerName || r.description || '').trim();
      if (!name || seen.has(name.toLowerCase()) || !meta?.audioBase64) continue;
      seen.add(name.toLowerCase());
      out.push({
        speakerName: name,
        role: meta?.role || undefined,
        slackUserId: meta?.slackUserId || undefined,
        mimeType: meta?.mimeType || 'audio/mp4',
        audioBase64: String(meta.audioBase64),
        vocalNotes: String(meta?.vocalNotes || ''),
        createdAt: String(meta?.createdAt || r.createdAt.toISOString()),
      });
      if (out.length >= limit) break;
    } catch {
      // ignore malformed
    }
  }
  return out;
}

export async function registerTeamVoiceProfile(params: {
  speakerName: string;
  role?: string;
  slackUserId?: string;
  audioBuffer: Buffer;
  mimeType: string;
}) {
  if (!genAI) throw new Error('GEMINI_API_KEY no configurada');
  if (params.audioBuffer.length > 5 * 1024 * 1024) {
    throw new Error('La muestra de voz debe pesar menos de 5 MB (ideal 10–25 segundos).');
  }

  const audioBase64 = params.audioBuffer.toString('base64');
  let vocalNotes = 'Muestra de voz registrada.';

  try {
    const model = genAI.getGenerativeModel({ model: 'gemini-2.5-flash' });
    const res = await model.generateContent([
      {
        text: `Analiza esta muestra de voz de ${params.speakerName} (${params.role || 'equipo Copper Giant'}). Describe en 1-2 frases breves sus rasgos vocales distintivos (género percibido, tono grave/medio/agudo, ritmo al hablar, acento/idioma) para ayudar a identificar su voz en futuras reuniones grupales.`,
      },
      { inlineData: { mimeType: params.mimeType, data: audioBase64 } },
    ]);
    vocalNotes = res.response.text()?.trim() || vocalNotes;
  } catch {
    // Keep default vocalNotes if analysis fails
  }

  const record: VoiceProfileRecord = {
    speakerName: params.speakerName.trim(),
    role: params.role?.trim() || undefined,
    slackUserId: params.slackUserId,
    mimeType: params.mimeType,
    audioBase64,
    vocalNotes,
    createdAt: new Date().toISOString(),
  };

  await prisma.systemAuditLog.create({
    data: {
      tenantId: COPPER_GIANT_TENANT_ID,
      action: 'TEAM_VOICE_PROFILE',
      description: record.speakerName,
      metadata: JSON.stringify(record),
    },
  });

  return {
    ok: true,
    speakerName: record.speakerName,
    role: record.role || null,
    vocalNotes: record.vocalNotes,
    bytes: params.audioBuffer.length,
  };
}

export async function processMeetingAudioWithVoices(params: {
  audioBuffer: Buffer;
  mimeType: string;
  filename: string;
  titleHint?: string;
  requester: string;
  rawInstructions?: string;
}) {
  if (!genAI) throw new Error('GEMINI_API_KEY no configurada');

  const voiceProfiles = await loadFullVoiceProfiles(6);
  const parts: any[] = [];

  if (voiceProfiles.length > 0) {
    parts.push({
      text: `MUESTRAS DE VOZ DE REFERENCIA DEL EQUIPO COPPER GIANT (${voiceProfiles.length} perfiles):\nUsa estas muestras acústicas y descripciones para identificar quién habla en la grabación principal de la reunión:`,
    });
    for (const vp of voiceProfiles) {
      parts.push({
        text: `[REFERENCIA DE VOZ -> ${vp.speakerName}${vp.role ? ` (${vp.role})` : ''}]: ${vp.vocalNotes}`,
      });
      parts.push({
        inlineData: { mimeType: vp.mimeType, data: vp.audioBase64 },
      });
    }
  } else {
    parts.push({
      text: 'No hay muestras de voz registradas aún; etiqueta a los participantes como "Hablante 1", "Hablante 2", etc. (o por su nombre si se presentan o alguien los llama por nombre en el audio).',
    });
  }

  const prompt = `
Eres Metis + Chronos de Copper Giant Resources Corp. Analiza el siguiente AUDIO DE REUNIÓN (${params.filename}) solicitado por ${params.requester}.
${params.titleHint ? `Título sugerido: ${params.titleHint}` : ''}
${params.rawInstructions ? `Instrucciones adicionales del usuario: ${params.rawInstructions}` : ''}

INSTRUCCIONES:
1. Escucha toda la grabación con atención.
2. Identifica a cada participante comparando con las muestras de voz de referencia (si hay) y por contexto del diálogo.
3. Devuelve EXCLUSIVAMENTE un JSON válido (sin markdown fences) con esta estructura:
{
  "title": "Título ejecutivo de la reunión",
  "participants": ["Nombre (Rol o confianza)"],
  "executiveSummary": ["Punto clave 1", "Punto clave 2", "..."],
  "decisions": ["Decisión 1", "..."],
  "actionItems": [
    { "title": "Tarea concreta", "owner": "Responsable", "priority": "High|Medium|Low", "dueDays": 2 }
  ],
  "ianDirectives": ["Regla o criterio estratégico expresado por Ian Harris, si aplica"],
  "attributedHighlights": [
    { "speaker": "Nombre", "timestamp": "MM:SS", "quote": "Resumen o cita clave de lo que dijo" }
  ]
}
`;

  parts.push({ text: prompt });
  parts.push({ inlineData: { mimeType: params.mimeType, data: params.audioBuffer.toString('base64') } });

  let rawJsonText = '';
  for (const modelName of ['gemini-3.1-pro-preview', 'gemini-2.5-flash'] as const) {
    try {
      const model = genAI.getGenerativeModel({ model: modelName });
      const res = await model.generateContent(parts);
      rawJsonText = res.response.text()?.trim() || '';
      if (rawJsonText) break;
    } catch {
      // fallback to 2.5-flash
    }
  }

  const cleaned = rawJsonText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
  let parsed: any = null;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const m = cleaned.match(/\{[\s\S]*\}/);
    if (m) {
      try {
        parsed = JSON.parse(m[0]);
      } catch {
        parsed = null;
      }
    }
  }

  if (!parsed) {
    return {
      ok: true,
      rawSummary: rawJsonText || 'Audio procesado.',
      tasksCreated: 0,
      profilesUsed: voiceProfiles.map((v) => v.speakerName),
    };
  }

  const actionItems: Array<{ title: string; owner?: string; priority?: string; dueDays?: number }> = Array.isArray(parsed.actionItems)
    ? parsed.actionItems
    : [];

  let tasksCreated = 0;
  for (const item of actionItems.slice(0, 8)) {
    const t = String(item?.title || '').trim();
    if (!t) continue;
    const dueDays = typeof item?.dueDays === 'number' && item.dueDays > 0 ? item.dueDays : 3;
    await prisma.task
      .create({
        data: {
          tenantId: COPPER_GIANT_TENANT_ID,
          title: item.owner ? `[${item.owner}] ${t}` : t,
          description: `Extraído automáticamente de reunión: ${parsed.title || params.filename} (subido por ${params.requester})`,
          priority: ['High', 'Medium', 'Low'].includes(String(item.priority)) ? String(item.priority) : 'Medium',
          dueDate: new Date(Date.now() + dueDays * 24 * 60 * 60 * 1000),
        },
      })
      .catch(() => {});
    tasksCreated++;
  }

  await prisma.systemAuditLog
    .create({
      data: {
        tenantId: COPPER_GIANT_TENANT_ID,
        action: 'MEETING_MINUTES_AUDIO',
        description: String(parsed.title || params.filename),
        metadata: JSON.stringify({
          filename: params.filename,
          requester: params.requester,
          profilesUsed: voiceProfiles.map((v) => v.speakerName),
          parsed,
        }),
      },
    })
    .catch(() => {});

  return {
    ok: true,
    title: parsed.title || params.filename,
    participants: parsed.participants || [],
    executiveSummary: parsed.executiveSummary || [],
    decisions: parsed.decisions || [],
    actionItems,
    tasksCreated,
    ianDirectives: parsed.ianDirectives || [],
    attributedHighlights: parsed.attributedHighlights || [],
    profilesUsed: voiceProfiles.map((v) => v.speakerName),
  };
}
