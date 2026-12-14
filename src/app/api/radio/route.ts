import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

const DEFAULT_STATIONS = [
  { id: '4oStw0r33so', mood: '🧠 Concentración', title: 'Modo Deep Focus — Ambient & Work 24/7', requestedBy: 'Emisora por Ánimo', isLive: true },
  { id: 'jfKfPfyJRdk', mood: '☕ Chill / Relax', title: 'Modo Chill — Lofi Hip Hop 24/7', requestedBy: 'Emisora por Ánimo', isLive: true },
  { id: '4xDzrJKXOOY', mood: '⚡ Energía', title: 'Modo Energía — Synthwave & Beats 24/7', requestedBy: 'Emisora por Ánimo', isLive: true },
  { id: 'fEvM-OUbaKs', mood: '🎩 Ejecutivo', title: 'Modo Ejecutivo — Jazz & Lounge 24/7', requestedBy: 'Emisora por Ánimo', isLive: true },
  { id: '1tB6K4gK8vE', mood: '🔥 Motivación', title: 'Modo Motivación — Classic Rock & Power', requestedBy: 'Emisora por Ánimo', isLive: false },
  { id: 'lTRiuFIWV54', mood: '🌊 Calma', title: 'Modo Calma — Piano & Anti-Estrés', requestedBy: 'Emisora por Ánimo', isLive: true },
  { id: '36YnV9STBqc', mood: '🚀 Flow', title: 'Modo Flow — Deep House & Electronic 24/7', requestedBy: 'Emisora por Ánimo', isLive: true },
  { id: 'DWcJFNfaw9c', mood: '☀️ Positivo', title: 'Modo Buena Vibra — Chillhop & Morning Beats', requestedBy: 'Emisora por Ánimo', isLive: true },
];

export async function GET() {
  try {
    const logs = await prisma.systemAuditLog.findMany({
      where: { action: 'RADIO_TRACK' },
      orderBy: { createdAt: 'desc' },
      take: 30,
    });

    const queue = logs
      .map((log) => {
        try {
          const meta = JSON.parse(log.metadata || '{}');
          if (!meta.videoId) return null;
          return {
            id: String(meta.videoId),
            logId: log.id,
            title: String(meta.title || log.description || 'Track'),
            requestedBy: String(meta.requestedBy || 'Equipo'),
            createdAt: log.createdAt,
          };
        } catch {
          return null;
        }
      })
      .filter(Boolean);

    return NextResponse.json({
      ok: true,
      queue,
      stations: DEFAULT_STATIONS,
    });
  } catch (err: any) {
    return NextResponse.json({ ok: false, error: err?.message, queue: [], stations: DEFAULT_STATIONS }, { status: 500 });
  }
}
