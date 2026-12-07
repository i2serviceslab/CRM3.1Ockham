import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession, COPPER_GIANT_TENANT_ID } from '@/lib/auth';
import { getGhlConfig, getGhlEcosystemSummary, ghlFetch, upsertContactToGhl, syncContactToBrevo } from '@/lib/ghl';

function isAuthorizedDaemon(request: Request) {
  const key = request.headers.get('x-daemon-key') || '';
  return Boolean(process.env.WHATSAPP_DAEMON_KEY && key === process.env.WHATSAPP_DAEMON_KEY);
}

/**
 * GET /api/ghl/sync — Estado en vivo del ecosistema GHL (contactos, pipelines, workflows, forms)
 */
export async function GET(request: Request) {
  const session = isAuthorizedDaemon(request) ? { user: 'daemon' } : await getSession();
  if (!session) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }
  try {
    const [summary, crmTotalContacts] = await Promise.all([
      getGhlEcosystemSummary(),
      prisma.contact.count(),
    ]);
    return NextResponse.json({ success: true, crmTotalContacts, checkedAt: new Date().toISOString(), ...summary });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

/**
 * POST /api/ghl/sync — Sincronización manual/programada CRM <-> GHL -> Brevo
 * body: { direction?: 'pull' | 'push' | 'both', limit?: number, offset?: number }
 */
export async function POST(request: Request) {
  const session = isAuthorizedDaemon(request) ? { user: 'daemon' } : await getSession();
  if (!session) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }

  const { locationId, configured } = getGhlConfig();
  if (!configured) {
    return NextResponse.json({ success: false, error: 'GHL not configured' }, { status: 400 });
  }

  try {
    const body = await request.json().catch(() => ({}));
    const direction = body.direction || 'pull';
    const limit = Math.min(Math.max(Number(body.limit || 50), 1), 200);
    const offset = Math.max(Number(body.offset || 0), 0);

    const report: any = { pulled: 0, createdInCrm: 0, syncedToBrevo: 0, pushedToGhl: 0, pushFailed: 0 };

    // 1. PULL: GHL -> CopperCRM + Brevo
    if (direction === 'pull' || direction === 'both') {
      const ghlRes = await ghlFetch(`/contacts/?locationId=${locationId}&limit=${Math.min(limit, 100)}`);
      const ghlContacts: any[] = ghlRes.body?.contacts || [];
      report.pulled = ghlContacts.length;

      for (const gc of ghlContacts) {
        const email = (gc.email || '').trim().toLowerCase() || null;
        const phone = (gc.phone || '').trim() || null;
        const name = (gc.contactName || `${gc.firstName || ''} ${gc.lastName || ''}`.trim() || email || phone || '').trim();
        if (!name || (!email && !phone)) continue;

        const existing = await prisma.contact.findFirst({
          where: {
            OR: [
              ...(email ? [{ email }] : []),
              ...(phone ? [{ phone }] : []),
            ],
          },
        });

        if (!existing) {
          const tagsStr = Array.from(new Set(['ghl-sync', ...(Array.isArray(gc.tags) ? gc.tags : [])])).join(', ');
          await prisma.contact.create({
            data: {
              tenantId: COPPER_GIANT_TENANT_ID,
              name,
              email,
              phone,
              company: gc.companyName || null,
              location: gc.city || null,
              investorType: 'Retail investor',
              stage: 'Interested - early',
              source: 'GoHighLevel',
              tags: tagsStr,
              leadScore: 20,
            },
          });
          report.createdInCrm += 1;
        }

        if (email) {
          const b = await syncContactToBrevo({ name, email, phone, company: gc.companyName, source: 'GoHighLevel' }).catch(() => null);
          if (b?.success) report.syncedToBrevo += 1;
        }
      }
    }

    // 2. PUSH: CopperCRM -> GHL (por lotes con pausa anti rate-limit)
    if (direction === 'push' || direction === 'both') {
      const crmContacts = await prisma.contact.findMany({
        where: {
          OR: [{ email: { not: null } }, { phone: { not: null } }],
        },
        orderBy: { updatedAt: 'desc' },
        take: limit,
        skip: offset,
      });

      for (const c of crmContacts) {
        const res = await upsertContactToGhl(c).catch(() => ({ success: false }));
        if (res?.success) report.pushedToGhl += 1;
        else if (!('skipped' in res && res.skipped)) report.pushFailed += 1;
        await new Promise((r) => setTimeout(r, 120));
      }
    }

    return NextResponse.json({ success: true, direction, report });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
