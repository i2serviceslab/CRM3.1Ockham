import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

const DEFAULT_STATIONS = [
  { id: '4GnVDPD01as', mood: '🧠 Concentración', title: 'Modo Deep Focus — Ambient Study Mix (4h)', requestedBy: 'Emisora por Ánimo', isLive: false },
  { id: 'n61ULEU7CO0', mood: '☕ Chill / Relax', title: 'Modo Chill — Lofi Hip Hop Beats', requestedBy: 'Emisora por Ánimo', isLive: false },
  { id: 'S10zEFq_wmg', mood: '⚡ Energía', title: 'Modo Energía — 2049 Synthwave Mix (1h)', requestedBy: 'Emisora por Ánimo', isLive: false },
  { id: 'MYPVQccHhAQ', mood: '🎩 Ejecutivo', title: 'Modo Ejecutivo — Smooth Piano Jazz', requestedBy: 'Emisora por Ánimo', isLive: false },
  { id: 'Wtw0EiiARVg', mood: '🔥 Motivación', title: 'Modo Motivación — Classic Rock Instrumental (2h)', requestedBy: 'Emisora por Ánimo', isLive: false },
  { id: '3NycM9lYdRI', mood: '🌊 Calma', title: 'Modo Calma — Relaxing Piano & Ambient', requestedBy: 'Emisora por Ánimo', isLive: false },
  { id: 'kLf3drTRhks', mood: '🚀 Flow', title: 'Modo Flow — Chill Deep House Mix', requestedBy: 'Emisora por Ánimo', isLive: false },
  { id: 'd0MeskbA0ec', mood: '☀️ Positivo', title: 'Modo Buena Vibra — Slow Mornings Jazzy Beats', requestedBy: 'Emisora por Ánimo', isLive: false },
  { id: 'DfilDGIIuKE', mood: '🌴 Afrobeat Vibes', title: 'Modo Afrobeat Vibes — African Lofi & Afrobeats Chill Mix', requestedBy: 'Emisora por Ánimo', isLive: false },
  { id: 'bmvedkokyMc', mood: '💃 Latin Music', title: 'Modo Latin Music — LoFi Reggaeton & Chill Latin Beats', requestedBy: 'Emisora por Ánimo', isLive: false },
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
            sortOrder: typeof meta.sortOrder === 'number' ? meta.sortOrder : null,
            createdAt: log.createdAt,
          };
        } catch {
          return null;
        }
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x))
      .sort((a, b) => {
        if (a.sortOrder !== null && b.sortOrder !== null) return a.sortOrder - b.sortOrder;
        if (a.sortOrder !== null) return 1;
        if (b.sortOrder !== null) return -1;
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      });

    return NextResponse.json({
      ok: true,
      queue,
      stations: DEFAULT_STATIONS,
    });
  } catch (err: any) {
    return NextResponse.json({ ok: false, error: err?.message, queue: [], stations: DEFAULT_STATIONS }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    const body = await request.json().catch(() => ({}));
    const logId = String(body?.logId || '').trim();
    if (!logId) {
      return NextResponse.json({ ok: false, error: 'logId requerido' }, { status: 400 });
    }
    await prisma.systemAuditLog.deleteMany({
      where: { id: logId, action: 'RADIO_TRACK' },
    });
    return NextResponse.json({ ok: true, deletedId: logId });
  } catch (err: any) {
    return NextResponse.json({ ok: false, error: err?.message }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  try {
    const body = await request.json().catch(() => ({}));
    const orderedLogIds: string[] = Array.isArray(body?.orderedLogIds)
      ? body.orderedLogIds.map((id: any) => String(id).trim()).filter(Boolean)
      : [];
    if (orderedLogIds.length === 0) {
      return NextResponse.json({ ok: false, error: 'orderedLogIds requerido' }, { status: 400 });
    }

    const logs = await prisma.systemAuditLog.findMany({
      where: { id: { in: orderedLogIds }, action: 'RADIO_TRACK' },
    });
    const byId = new Map(logs.map((l) => [l.id, l]));

    for (let i = 0; i < orderedLogIds.length; i++) {
      const log = byId.get(orderedLogIds[i]);
      if (!log) continue;
      let meta: any = {};
      try {
        meta = JSON.parse(log.metadata || '{}');
      } catch {}
      meta.sortOrder = i;
      await prisma.systemAuditLog.update({
        where: { id: log.id },
        data: { metadata: JSON.stringify(meta) },
      });
    }

    return NextResponse.json({ ok: true, updatedCount: orderedLogIds.length });
  } catch (err: any) {
    return NextResponse.json({ ok: false, error: err?.message }, { status: 500 });
  }
}
