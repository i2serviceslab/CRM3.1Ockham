import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

const DEFAULT_STATIONS = [
  { id: 'jfKfPfyJRdk', title: 'Lofi Hip Hop Radio 24/7 (Lofi Girl)', requestedBy: 'Copper Giant Radio', isLive: true },
  { id: '4xDzrJKXOOY', title: 'Synthwave / Chillout Radio 24/7', requestedBy: 'Copper Giant Radio', isLive: true },
  { id: '4oStw0r33so', title: 'Deep Focus / Ambient Work 24/7', requestedBy: 'Copper Giant Radio', isLive: true },
  { id: 'fEvM-OUbaKs', title: 'Coffee Shop Jazz Radio 24/7', requestedBy: 'Copper Giant Radio', isLive: true },
  { id: '1tB6K4gK8vE', title: 'Classic Rock & Blues Mix', requestedBy: 'Copper Giant Radio', isLive: false },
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
