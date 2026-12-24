import { prisma } from '@/lib/prisma';
import { postSlackMessage, SLACK_CHANNELS, notifySlackArgus } from '@/lib/slack-client';
import { enqueueWhatsAppMessage } from '@/lib/whatsapp-queue';
import {
  runDjGreeting,
  runEcosystemNewsRadar,
  runIrReleaseRadar,
  runMarketAndIntentPulse,
  runMarketSessionReport,
  runPostDeployAudit,
  runRoadshowFollowupWatch,
  runTeamHandoffAndHygiene,
} from '@/lib/slack-proactive';

const g = globalThis as unknown as {
  __cgProactiveSchedulerStarted?: boolean;
  __cgProactiveTickRunning?: boolean;
};

function getBogotaClock() {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
    hour12: false,
  }).formatToParts(now);

  const map: Record<string, string> = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }

  const dateKey = `${map.year}-${map.month}-${map.day}`;
  const hour = Number(map.hour);
  const minute = Number(map.minute);
  const weekday = map.weekday; // Mon, Tue, Wed, Thu, Fri, Sat, Sun
  const isWeekday = !['Sat', 'Sun'].includes(weekday);

  return { dateKey, hour, minute, weekday, isWeekday };
}

async function claimDailySlot(slotName: string, dateKey: string): Promise<boolean> {
  const description = `PROACTIVE_SLOT:${dateKey}:${slotName}`;
  const existing = await prisma.systemAuditLog.findFirst({
    where: { action: 'PROACTIVE_CRON_SLOT', description },
    select: { id: true },
  });
  if (existing) return false;

  await prisma.systemAuditLog.create({
    data: {
      action: 'PROACTIVE_CRON_SLOT',
      description,
      metadata: JSON.stringify({ slotName, dateKey, triggeredAt: new Date().toISOString() }),
    },
  });
  return true;
}

async function runMorningBriefingDirect() {
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const endOfDay = new Date(startOfDay);
  endOfDay.setDate(endOfDay.getDate() + 1);
  const last24h = new Date(Date.now() - 24 * 60 * 60 * 1000);

  const [todayEvents, pendingTasks, recentContacts, admins, webOk] = await Promise.all([
    prisma.calendarEvent.findMany({
      where: { startTime: { gte: startOfDay, lt: endOfDay } },
      orderBy: { startTime: 'asc' },
      take: 10,
    }),
    prisma.task.findMany({
      where: { status: { not: 'COMPLETED' } },
      orderBy: { dueDate: 'asc' },
      take: 10,
    }),
    prisma.contact.count({ where: { createdAt: { gte: last24h } } }),
    prisma.user.findMany({
      where: { role: { in: ['SUPER_ADMIN', 'TENANT_ADMIN'] } },
      select: { phone: true },
    }),
    fetch('https://coppergiant.com', { method: 'HEAD' }).then((r) => r.ok).catch(() => false),
  ]);

  const lines = [
    `☀️ *Briefing Matutino — Copper Giant CRM*`,
    `• Contactos nuevos (24h): *${recentContacts}*`,
    `• Reuniones hoy: *${todayEvents.length}*`,
    `• Tareas pendientes: *${pendingTasks.length}*`,
  ];
  if (todayEvents.length > 0) {
    lines.push('', '*Agenda de hoy:*');
    todayEvents.slice(0, 4).forEach((e) => {
      lines.push(`- ${e.title} (${new Date(e.startTime).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' })})`);
    });
  }

  const text = lines.join('\n');
  await postSlackMessage({ channel: SLACK_CHANNELS.team(), text });
  await notifySlackArgus(
    `💚 *Heartbeat Infraestructura:* CRM DB OK | Web \`coppergiant.com\`: ${webOk ? 'ONLINE' : '⚠️ REVISAR'} | GHL: ${process.env.GHL_PRIVATE_TOKEN ? 'ON' : 'OFF'} | Brevo: ${process.env.BREVO_API_KEY ? 'ON' : 'OFF'}`
  );

  for (const phone of admins.map((a) => a.phone).filter(Boolean)) {
    enqueueWhatsAppMessage({ to: phone, text, senderName: 'Briefing Matutino' });
  }
}

async function runDueRemindersDirect() {
  const now = new Date();
  const dueReminders = await prisma.task.findMany({
    where: {
      status: { not: 'COMPLETED' },
      title: { startsWith: '[REMINDER:' },
      dueDate: { lte: now },
    },
    take: 20,
  });

  for (const r of dueReminders) {
    const m = r.title.match(/^\[REMINDER:([A-Z0-9]+)\]\s*(.+)$/);
    if (m) {
      await postSlackMessage({
        channel: m[1],
        text: `⏰ *Recordatorio de Olimpo:*\n${m[2]}`,
      });
      await prisma.task.update({ where: { id: r.id }, data: { status: 'COMPLETED' } });
    }
  }
}

async function tickProactiveScheduler() {
  if (g.__cgProactiveTickRunning) return;
  g.__cgProactiveTickRunning = true;

  try {
    const { dateKey, hour, minute, weekday, isWeekday } = getBogotaClock();
    const totalMinutes = hour * 60 + minute;

    // Every tick (60s): due Slack reminders
    await runDueRemindersDirect().catch((e) => console.error('[ProactiveCron] reminders err:', e?.message));

    if (!isWeekday) return;

    // 08:00 CO -> Morning briefing + IR Radar + DJ + Roadshow watch
    if (totalMinutes >= 8 * 60 && totalMinutes < 8 * 60 + 20) {
      if (await claimDailySlot('morning_briefing', dateKey)) {
        await Promise.allSettled([
          runMorningBriefingDirect(),
          runIrReleaseRadar(),
          runDjGreeting('morning'),
          runRoadshowFollowupWatch(),
        ]);
      }
    }

    // 09:35 CO -> Market Open + Social Sentiment
    if (totalMinutes >= 9 * 60 + 35 && totalMinutes < 9 * 60 + 55) {
      if (await claimDailySlot('market_open', dateKey)) {
        await runMarketSessionReport('open');
      }
    }

    // 10:00, 12:30, 15:00, 17:30 CO -> News Radar (Cobre, Copper Giant, Ian Harris)
    for (const [label, targetMin] of [
      ['news_1000', 10 * 60],
      ['news_1230', 12 * 60 + 30],
      ['news_1500', 15 * 60],
      ['news_1730', 17 * 60 + 30],
    ] as const) {
      if (totalMinutes >= targetMin && totalMinutes < targetMin + 20) {
        if (await claimDailySlot(label, dateKey)) {
          await runEcosystemNewsRadar();
        }
      }
    }

    // 12:30 CO -> Midday Pulse + Post-deploy SEO/SSOT audit
    if (totalMinutes >= 12 * 60 + 30 && totalMinutes < 12 * 60 + 50) {
      if (await claimDailySlot('midday_pulse', dateKey)) {
        await Promise.allSettled([
          runMarketAndIntentPulse(),
          runRoadshowFollowupWatch(),
          runPostDeployAudit(),
        ]);
      }
    }

    // 16:10 CO -> Market Close + Social Sentiment
    if (totalMinutes >= 16 * 60 + 10 && totalMinutes < 16 * 60 + 30) {
      if (await claimDailySlot('market_close', dateKey)) {
        await runMarketSessionReport('close');
      }
    }

    // Friday 16:30 CO -> DJ Friday + CRM Hygiene
    if (weekday === 'Fri' && totalMinutes >= 16 * 60 + 30 && totalMinutes < 16 * 60 + 50) {
      if (await claimDailySlot('friday_wrap', dateKey)) {
        await Promise.allSettled([
          runDjGreeting('friday'),
          runTeamHandoffAndHygiene('hygiene'),
        ]);
      }
    }

    // 18:00 CO -> Evening Handoff + Celebrations
    if (totalMinutes >= 18 * 60 && totalMinutes < 18 * 60 + 20) {
      if (await claimDailySlot('evening_handoff', dateKey)) {
        await Promise.allSettled([
          runTeamHandoffAndHygiene('celebration'),
          runTeamHandoffAndHygiene('handoff'),
        ]);
      }
    }
  } catch (err: any) {
    console.error('[ProactiveCron] tick error:', err?.message);
  } finally {
    g.__cgProactiveTickRunning = false;
  }
}

export function startProactiveScheduler() {
  if (g.__cgProactiveSchedulerStarted) return;
  g.__cgProactiveSchedulerStarted = true;
  console.log('⏰ [ProactiveCron] Scheduler de Olimpo en Slack activo (America/Bogota, intervalo 60s)');

  // Initial check 15s after boot, then every 60s
  setTimeout(() => {
    void tickProactiveScheduler();
  }, 15_000);
  const timer = setInterval(() => {
    void tickProactiveScheduler();
  }, 60_000);
  if (typeof timer.unref === 'function') timer.unref();
}
