/**
 * GoHighLevel (API v2) & Brevo Sync Client for CopperCRM
 */

const GHL_BASE_URL = 'https://services.leadconnectorhq.com';
const GHL_API_VERSION = '2021-07-28';

export function getGhlConfig() {
  const token = (process.env.GHL_PRIVATE_TOKEN || '').trim();
  const locationId = (process.env.GHL_LOCATION_ID || '').trim();
  return { token, locationId, configured: Boolean(token && locationId) };
}

export async function ghlFetch(path: string, init: RequestInit = {}) {
  const { token, configured } = getGhlConfig();
  if (!configured) {
    throw new Error('GHL_PRIVATE_TOKEN o GHL_LOCATION_ID no configurados');
  }
  const res = await fetch(`${GHL_BASE_URL}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      Version: GHL_API_VERSION,
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  });
  const text = await res.text();
  let body: any = text;
  try {
    body = JSON.parse(text);
  } catch {
    // raw text
  }
  return { ok: res.ok, status: res.status, body };
}

function splitName(fullName: string): { firstName: string; lastName: string } {
  const clean = (fullName || '').trim();
  if (!clean) return { firstName: 'Contacto', lastName: '' };
  const parts = clean.split(/\s+/);
  if (parts.length === 1) return { firstName: parts[0], lastName: '' };
  return { firstName: parts[0], lastName: parts.slice(1).join(' ') };
}

function buildContactTags(contact: {
  tags?: string | null;
  source?: string | null;
  investorType?: string | null;
}): string[] {
  const set = new Set<string>(['crm-sync']);
  if (contact.tags) {
    for (const t of contact.tags.split(',')) {
      const clean = t.trim().toLowerCase();
      if (clean) set.add(clean);
    }
  }
  if (contact.source) {
    const srcSlug = contact.source.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    if (srcSlug) set.add(`src-${srcSlug}`);
  }
  if (contact.investorType) {
    const invSlug = contact.investorType.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    if (invSlug) set.add(`inv-${invSlug}`);
  }
  return Array.from(set).slice(0, 15);
}

/**
 * Upserts a CRM contact into GoHighLevel (idempotent by email or phone).
 */
export async function upsertContactToGhl(contact: {
  name: string;
  email?: string | null;
  phone?: string | null;
  whatsapp?: string | null;
  company?: string | null;
  title?: string | null;
  location?: string | null;
  source?: string | null;
  investorType?: string | null;
  tags?: string | null;
}) {
  const { locationId, configured } = getGhlConfig();
  if (!configured) return { success: false, skipped: true, reason: 'GHL not configured' };

  const email = (contact.email || '').trim().toLowerCase() || undefined;
  const rawPhone = (contact.phone || contact.whatsapp || '').trim();
  const phone = rawPhone || undefined;

  if (!email && !phone) {
    return { success: false, skipped: true, reason: 'No email or phone for GHL upsert' };
  }

  const { firstName, lastName } = splitName(contact.name);
  const payload: Record<string, any> = {
    locationId,
    firstName,
    ...(lastName ? { lastName } : {}),
    name: contact.name,
    ...(email ? { email } : {}),
    ...(phone ? { phone } : {}),
    ...(contact.company ? { companyName: contact.company } : {}),
    ...(contact.location ? { city: contact.location } : {}),
    source: contact.source || 'CopperCRM',
    tags: buildContactTags(contact),
  };

  const res = await ghlFetch('/contacts/upsert', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

  return {
    success: res.ok,
    status: res.status,
    ghlContactId: res.body?.contact?.id || null,
    new: Boolean(res.body?.new),
    error: res.ok ? null : (res.body?.message || res.body?.error || `HTTP ${res.status}`),
  };
}

/**
 * Syncs a contact to Brevo List #3 (Copper Giant) from Next.js API routes.
 */
export async function syncContactToBrevo(contact: {
  name: string;
  email?: string | null;
  phone?: string | null;
  company?: string | null;
  title?: string | null;
  source?: string | null;
}) {
  const apiKey = (process.env.BREVO_API_KEY || '').trim();
  const listId = parseInt(process.env.BREVO_LIST_ID || '3', 10);
  const email = (contact.email || '').trim().toLowerCase();

  if (!apiKey || !email) {
    return { success: false, skipped: true, reason: !apiKey ? 'BREVO_API_KEY missing' : 'No email' };
  }

  const { firstName, lastName } = splitName(contact.name);
  const attributes: Record<string, any> = {
    FIRSTNAME: firstName,
    LASTNAME: lastName,
    COMPANY: contact.company || '',
    JOB_TITLE: contact.title || '',
    SOURCE: contact.source || 'GoHighLevel',
  };
  if (contact.phone) attributes.SMS = contact.phone;

  const res = await fetch('https://api.brevo.com/v3/contacts', {
    method: 'POST',
    headers: {
      'api-key': apiKey,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      email,
      attributes,
      listIds: [listId],
      updateEnabled: true,
    }),
  });

  const text = await res.text();
  let body: any = text;
  try {
    body = JSON.parse(text);
  } catch {
    // ignore
  }

  return {
    success: res.ok,
    status: res.status,
    id: body?.id || null,
    error: res.ok ? null : (body?.message || `HTTP ${res.status}`),
  };
}

export async function getGhlEcosystemSummary() {
  const { locationId, configured } = getGhlConfig();
  if (!configured) return { configured: false };

  const [locRes, contactsRes, pipesRes, wfRes, formsRes, tagsRes, oppsRes] = await Promise.all([
    ghlFetch(`/locations/${locationId}`),
    ghlFetch(`/contacts/?locationId=${locationId}&limit=10`),
    ghlFetch(`/opportunities/pipelines?locationId=${locationId}`),
    ghlFetch(`/workflows/?locationId=${locationId}`),
    ghlFetch(`/forms/?locationId=${locationId}`),
    ghlFetch(`/locations/${locationId}/tags`),
    ghlFetch(`/opportunities/search?location_id=${locationId}&limit=20`).catch(() => ({ ok: false, status: 0, body: {} })),
  ]);

  const opps = oppsRes.body?.opportunities || [];
  const totalOpportunities = oppsRes.body?.meta?.total ?? opps.length;
  const opportunitiesValue = opps.reduce((acc: number, o: any) => acc + Number(o.monetaryValue || 0), 0);

  return {
    configured: true,
    locationId,
    locationName: locRes.body?.location?.name || 'Libero Cobre',
    totalContacts: contactsRes.body?.meta?.total ?? (contactsRes.body?.contacts?.length || 0),
    recentContacts: (contactsRes.body?.contacts || []).slice(0, 8).map((c: any) => ({
      id: c.id,
      name: c.contactName || `${c.firstName || ''} ${c.lastName || ''}`.trim() || c.email || 'Contacto',
      email: c.email || '',
      phone: c.phone || '',
      source: c.source || 'GoHighLevel',
      tags: Array.isArray(c.tags) ? c.tags : [],
      dateAdded: c.dateAdded || '',
    })),
    totalOpportunities,
    opportunitiesValue,
    pipelines: (pipesRes.body?.pipelines || []).map((p: any) => ({
      id: p.id,
      name: p.name,
      stages: (p.stages || []).map((s: any) => s.name),
    })),
    workflows: (wfRes.body?.workflows || []).map((w: any) => ({
      id: w.id,
      name: w.name,
      status: w.status,
    })),
    forms: (formsRes.body?.forms || []).map((f: any) => ({
      id: f.id,
      name: f.name,
    })),
    tags: (tagsRes.body?.tags || []).map((t: any) => t.name),
  };
}
