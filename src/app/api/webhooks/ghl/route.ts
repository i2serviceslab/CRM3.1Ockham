import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { COPPER_GIANT_TENANT_ID } from '@/lib/auth';
import { syncContactToBrevo } from '@/lib/ghl';
import { notifySlackLeads } from '@/lib/slack-client';

/**
 * Webhook receptor de GoHighLevel (Workflows / Forms / ContactCreate / ContactUpdate).
 * Crea o actualiza el contacto en CopperCRM y lo sincroniza a Brevo (Lista #3).
 */
export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}));
    const rawContact = body.contact || body;

    const firstName = (rawContact.first_name || rawContact.firstName || '').trim();
    const lastName = (rawContact.last_name || rawContact.lastName || '').trim();
    const fullName = (
      rawContact.full_name ||
      rawContact.name ||
      rawContact.contactName ||
      `${firstName} ${lastName}`.trim()
    ).trim();

    const email = (rawContact.email || '').trim().toLowerCase() || null;
    const phone = (rawContact.phone || rawContact.phoneNumber || '').trim() || null;
    const company = (rawContact.companyName || rawContact.company || '').trim() || null;
    const location = ([rawContact.city, rawContact.state, rawContact.country].filter(Boolean).join(', ') || '').trim() || null;
    const tagsArr: string[] = Array.isArray(rawContact.tags)
      ? rawContact.tags
      : typeof rawContact.tags === 'string'
        ? rawContact.tags.split(',').map((t: string) => t.trim()).filter(Boolean)
        : [];
    const tagsStr = Array.from(new Set(['ghl-sync', ...tagsArr])).join(', ');

    if (!fullName && !email && !phone) {
      return NextResponse.json({ success: false, error: 'Payload sin nombre, email o teléfono' }, { status: 400 });
    }

    const displayName = fullName || email || phone || 'Contacto GHL';

    // Buscar si ya existe por email o teléfono para evitar duplicados
    const existing = await prisma.contact.findFirst({
      where: {
        OR: [
          ...(email ? [{ email }] : []),
          ...(phone ? [{ phone }] : []),
        ],
      },
    });

    let contact;
    let action: 'created' | 'updated' = 'created';

    if (existing) {
      action = 'updated';
      const mergedTags = Array.from(
        new Set([
          ...(existing.tags ? existing.tags.split(',').map((t) => t.trim()).filter(Boolean) : []),
          ...tagsArr,
          'ghl-sync',
        ])
      ).join(', ');

      contact = await prisma.contact.update({
        where: { id: existing.id },
        data: {
          name: existing.name || displayName,
          email: existing.email || email,
          phone: existing.phone || phone,
          company: existing.company || company,
          location: existing.location || location,
          tags: mergedTags,
        },
      });
    } else {
      contact = await prisma.contact.create({
        data: {
          tenantId: COPPER_GIANT_TENANT_ID,
          name: displayName,
          email,
          phone,
          company,
          location,
          investorType: 'Retail investor',
          stage: 'Interested - early',
          source: 'GoHighLevel',
          tags: tagsStr,
          leadScore: 25,
          timelineActivities: {
            create: {
              type: 'NOTE',
              title: 'Sincronizado desde GoHighLevel',
              description: `Contacto recibido automáticamente vía Webhook de GoHighLevel (${tagsStr}).`,
            },
          },
        },
      });
    }

    const brevoResult = await syncContactToBrevo({
      name: contact.name,
      email: contact.email,
      phone: contact.phone,
      company: contact.company,
      title: contact.title,
      source: 'GoHighLevel',
    }).catch((err: any) => ({ success: false, error: err?.message || 'Brevo error' }));

    if (action === 'created') {
      notifySlackLeads(
        `🌐 *Nuevo Lead desde GoHighLevel (sincronizado a CRM + Brevo)*\n• *Nombre:* ${contact.name}\n• *Empresa:* ${contact.company || 'N/A'}\n• *Email:* ${contact.email || 'N/A'} | *Tel:* ${contact.phone || 'N/A'}`
      ).catch(() => {});
    }

    return NextResponse.json({
      success: true,
      action,
      contactId: contact.id,
      brevo: brevoResult,
    });
  } catch (error: any) {
    console.error('[GHL Webhook Error]:', error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
