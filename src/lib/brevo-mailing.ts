import * as cheerio from 'cheerio';

const BREVO_API_BASE = 'https://api.brevo.com/v3';

export interface BrevoCampaignSummary {
  id: number;
  name: string;
  subject: string;
  status: string;
  scheduledAt?: string;
  listIds?: number[];
}

function getBrevoKey(): string {
  const key = process.env.BREVO_API_KEY;
  if (!key) throw new Error('BREVO_API_KEY no configurada en el servidor');
  return key;
}

async function brevoFetch(path: string, method = 'GET', body?: unknown) {
  const key = getBrevoKey();
  const res = await fetch(`${BREVO_API_BASE}${path}`, {
    method,
    headers: {
      'api-key': key,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let data: any = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    throw new Error(`Brevo ${method} ${path} (${res.status}): ${data?.message || text}`);
  }
  return data;
}

/**
 * Parses a date/time string in Colombia time (America/Bogota, UTC-05:00) into a UTC ISO string
 * suitable for Brevo `scheduledAt`.
 */
export function parseColombiaDateTimeToIso(input?: string): string | undefined {
  if (!input) return undefined;
  const raw = input.trim();
  if (!raw) return undefined;

  // Already ISO with timezone offset or Z
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:\d{2})$/i.test(raw)) {
    const d = new Date(raw);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }

  // "YYYY-MM-DD HH:mm" or "YYYY-MM-DDTHH:mm" (assume Colombia -05:00)
  const ymdHm = raw.match(/^(\d{4}-\d{2}-\d{2})[T\s](\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (ymdHm) {
    const [, ymd, hh, mm, ss = '00'] = ymdHm;
    const d = new Date(`${ymd}T${hh.padStart(2, '0')}:${mm}:${ss}-05:00`);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }

  // Relative phrases in Spanish/English: "hoy 3:30 pm", "mañana 8:00 am", "today 14:00"
  const nowBogota = new Date(Date.now() - 5 * 3600 * 1000);
  const baseDate = new Date(Date.UTC(nowBogota.getUTCFullYear(), nowBogota.getUTCMonth(), nowBogota.getUTCDate()));
  const lower = raw.toLowerCase();
  if (/ma[ñn]ana|tomorrow/.test(lower)) {
    baseDate.setUTCDate(baseDate.getUTCDate() + 1);
  }
  const timeMatch = lower.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?/);
  if (timeMatch && (/hoy|ma[ñn]ana|today|tomorrow/.test(lower) || /^\d{1,2}(:\d{2})?\s*(am|pm)/i.test(lower))) {
    let hour = parseInt(timeMatch[1], 10);
    const min = parseInt(timeMatch[2] || '0', 10);
    const mer = (timeMatch[3] || '').replace(/\./g, '');
    if (mer === 'pm' && hour < 12) hour += 12;
    if (mer === 'am' && hour === 12) hour = 0;
    const y = baseDate.getUTCFullYear();
    const m = String(baseDate.getUTCMonth() + 1).padStart(2, '0');
    const day = String(baseDate.getUTCDate()).padStart(2, '0');
    const d = new Date(`${y}-${m}-${day}T${String(hour).padStart(2, '0')}:${String(min).padStart(2, '0')}:00-05:00`);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }

  const fallback = new Date(raw);
  if (!Number.isNaN(fallback.getTime())) return fallback.toISOString();
  return undefined;
}

/**
 * Unescapes HTML if it was pasted directly into a Slack message (where Slack converts < > & to entities).
 */
export function normalizeUploadedOrPastedHtml(raw: string): string {
  const trimmed = raw.trim();
  if (/^<!DOCTYPE\s+html/i.test(trimmed) && /&lt;html/i.test(trimmed)) {
    return trimmed
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&')
      .replace(/[\u201C\u201D]/g, '"')
      .replace(/[\u2018\u2019]/g, "'");
  }
  if (/^&lt;(!DOCTYPE\s+html|html)/i.test(trimmed)) {
    return trimmed
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&')
      .replace(/[\u201C\u201D]/g, '"')
      .replace(/[\u2018\u2019]/g, "'");
  }
  return raw;
}

/**
 * Wraps any uploaded HTML document with Copper Giant's official Email Header & Footer.
 * Preserves existing official wrapper if already present.
 */
export function wrapWithCopperOfficialHeaderFooter(
  rawHtmlInput: string,
  subjectHint?: string
): { html: string; inferredSubject: string; alreadyHadOfficialWrapper: boolean } {
  const rawHtml = normalizeUploadedOrPastedHtml(rawHtmlInput);
  const hasHeaderImg = rawHtml.includes('ae54abd8-69d2-99c4-31b5-73800811de9b.jpg') || rawHtml.includes('4bb72eae-3a45-0641-6767-ae11beebc208.png');
  const hasUnsub = rawHtml.includes('{{ unsubscribe }}');

  const $ = cheerio.load(rawHtml);
  const titleText = $('title').first().text().trim();
  const h1Text = $('h1').first().text().trim();
  const inferredSubject =
    (subjectHint && subjectHint.trim()) ||
    h1Text ||
    titleText ||
    'Copper Giant Resources Corp. — Investor Update';

  if (hasHeaderImg && hasUnsub) {
    return { html: rawHtml, inferredSubject, alreadyHadOfficialWrapper: true };
  }

  // Extract styles from <head> if any
  const extraStyles: string[] = [];
  $('head style').each((_, el) => {
    const css = $(el).html();
    if (css) extraStyles.push(css);
  });

  // Extract inner body (if full HTML document) or use rawHtml directly (if fragment)
  const bodyEl = $('body');
  const innerBody = bodyEl.length ? (bodyEl.html() || rawHtml) : rawHtml;

  const wrappedHtml = `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="X-UA-Compatible" content="IE=edge">
  <meta name="x-apple-disable-message-reformatting">
  <title>${inferredSubject.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800;900&display=swap" rel="stylesheet">
  <style>
    @media only screen and (max-width: 650px) {
      .container-table { width: 100% !important; border-radius: 0 !important; }
      .logo-cell { padding-left: 15px !important; }
      .logo-image { width: 260px !important; height: auto !important; }
      .hide-mobile { display: none !important; width: 0 !important; height: 0 !important; }
      .nav-btn { padding: 8px 12px !important; font-size: 10px !important; }
    }
    ${extraStyles.join('\n')}
  </style>
</head>
<body style="margin: 0; padding: 0; background-color: #050505; font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Arial, sans-serif; -webkit-text-size-adjust: 100%; -ms-text-size-adjust: 100%;">
  <table border="0" cellpadding="0" cellspacing="0" width="100%" style="background-color: #050505; padding: 25px 0;">
    <tr>
      <td align="center" valign="top">
        <!-- MAIN CONTAINER 650px -->
        <table border="0" cellpadding="0" cellspacing="0" width="650" class="container-table" style="background-color: #ffffff; border-collapse: collapse; overflow: hidden; border-radius: 16px; box-shadow: 0 20px 50px rgba(0,0,0,0.8); width: 650px; max-width: 650px;">

          <!-- ===== OFFICIAL COPPER GIANT HEADER ===== -->
          <tr>
            <td background="https://coppergiant.com/assets/email-header-bg.jpg" bgcolor="#000000" width="650" height="158" valign="middle" style="background-image: url('https://coppergiant.com/assets/email-header-bg.jpg'); background-size: cover; background-position: center; height: 158px; padding: 0;">
              <table border="0" cellpadding="0" cellspacing="0" width="100%" style="width: 100%; border-collapse: collapse;">
                <tr>
                  <td align="left" valign="middle" style="padding-left: 30px; width: 444px;" class="logo-cell">
                    <a href="https://coppergiant.com/" target="_blank" style="text-decoration: none;">
                      <img src="https://coppergiant.com/assets/email-logo-copper-giant.png" alt="Copper Giant" width="415" height="71" border="0" class="logo-image" style="display: block; border: 0; outline: none; width: 415px; height: 71px; max-width: 100%;">
                    </a>
                  </td>
                  <td align="right" valign="middle" style="padding-right: 25px; width: 206px;" class="hide-mobile">
                    <a href="https://coppergiant.com/" target="_blank" style="text-decoration: none;">
                      <img src="https://coppergiant.com/assets/email-rise-with-copper.png" alt="Rise With Copper" width="107" height="29" border="0" style="display: block; border: 0; outline: none; width: 107px; height: 29px;">
                    </a>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- ===== OFFICIAL NAVIGATION CAPSULE BAR ===== -->
          <tr>
            <td valign="top" style="background-color: #000000; padding: 16px 0 18px 0; border-bottom: 3px solid #EE2A35;">
              <table border="0" cellpadding="0" cellspacing="0" align="center" style="margin: 0 auto; border-collapse: collapse;">
                <tr>
                  <td align="center" bgcolor="#EE3124" style="border-radius: 8px;">
                    <a href="https://coppergiant.com/news.html" target="_blank" class="nav-btn" style="display: inline-block; font-family: 'Inter', Arial, sans-serif; font-size: 11px; font-weight: 800; color: #ffffff; text-decoration: none; padding: 8px 18px; text-transform: uppercase; letter-spacing: 0.05em;">NEWS</a>
                  </td>
                  <td width="14" style="width: 14px; font-size: 0; line-height: 0;">&nbsp;</td>
                  <td align="center" bgcolor="#EE3124" style="border-radius: 8px;">
                    <a href="https://coppergiant.com/investors.html" target="_blank" class="nav-btn" style="display: inline-block; font-family: 'Inter', Arial, sans-serif; font-size: 11px; font-weight: 800; color: #ffffff; text-decoration: none; padding: 8px 18px; text-transform: uppercase; letter-spacing: 0.05em;">INVESTORS</a>
                  </td>
                  <td width="14" style="width: 14px; font-size: 0; line-height: 0;">&nbsp;</td>
                  <td align="center" bgcolor="#9E211B" style="border-radius: 8px;">
                    <a href="https://coppergiant.com/assets/corporate-presentation.pdf" target="_blank" class="nav-btn" style="display: inline-block; font-family: 'Inter', Arial, sans-serif; font-size: 11px; font-weight: 800; color: #ffffff; text-decoration: none; padding: 8px 18px; text-transform: uppercase; letter-spacing: 0.05em;">VIEW PRESENTATION</a>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- ===== UPLOADED EMAIL BODY ===== -->
          <tr>
            <td bgcolor="#FFFFFF" style="background-color: #FFFFFF; padding: 0;">
              ${innerBody}
            </td>
          </tr>

          <!-- ===== OFFICIAL COPPER GIANT FOOTER ===== -->
          <tr>
            <td bgcolor="#000000" width="650" valign="top" style="background-color: #000000; padding: 25px 0 30px 0;">
              <table border="0" cellpadding="0" cellspacing="0" width="100%" style="width: 100%; border-collapse: collapse;">
                <tr>
                  <td align="center" valign="top" style="padding: 0 20px;">
                    <table border="0" cellpadding="0" cellspacing="0" width="100%">
                      <tr>
                        <td align="center" style="padding-bottom: 20px; border-bottom: 1px solid rgba(255,255,255,0.08);">
                          <table border="0" cellpadding="0" cellspacing="0" align="center">
                            <tr>
                              <td style="padding: 0 12px;">
                                <a href="https://x.com/Cu_Giant" target="_blank">
                                  <img src="https://img.icons8.com/ios-filled/50/ffffff/twitterx.png" alt="X (Twitter)" width="22" height="22" style="display: block; border: 0;">
                                </a>
                              </td>
                              <td style="padding: 0 12px;">
                                <a href="https://www.linkedin.com/company/coppergiant" target="_blank">
                                  <img src="https://img.icons8.com/ios-filled/50/ffffff/linkedin.png" alt="LinkedIn" width="22" height="22" style="display: block; border: 0;">
                                </a>
                              </td>
                              <td style="padding: 0 12px;">
                                <a href="https://www.facebook.com/cugiant" target="_blank">
                                  <img src="https://img.icons8.com/ios-filled/50/ffffff/facebook-new.png" alt="Facebook" width="22" height="22" style="display: block; border: 0;">
                                </a>
                              </td>
                              <td style="padding: 0 12px;">
                                <a href="https://www.instagram.com/cu_giant/" target="_blank">
                                  <img src="https://img.icons8.com/ios-filled/50/ffffff/instagram-new.png" alt="Instagram" width="22" height="22" style="display: block; border: 0;">
                                </a>
                              </td>
                              <td style="padding: 0 12px;">
                                <a href="https://www.youtube.com/@coppergiantco" target="_blank">
                                  <img src="https://img.icons8.com/ios-filled/50/ffffff/youtube-play.png" alt="YouTube" width="22" height="22" style="display: block; border: 0;">
                                </a>
                              </td>
                            </tr>
                          </table>
                        </td>
                      </tr>
                      <tr>
                        <td align="center" style="font-family: 'Inter', Arial, sans-serif; font-size: 12px; color: rgba(255,255,255,0.5); line-height: 1.6; padding-top: 15px; padding-bottom: 15px; border-bottom: 1px solid rgba(255,255,255,0.08);">
                          <strong style="color: rgba(255,255,255,0.75);">Copper Giant Resources Corp.</strong> (TSXV: CGNT | OTCQX: CGNRF | FRA: 29H0)<br>
                          3123 - 595 Burrard Street, Vancouver, BC, V7X 1J1, Canada<br>
                          <strong style="color: rgba(255,255,255,0.65);">Contact:</strong> <a href="mailto:info@coppergiant.com" style="color: #EE2A35; text-decoration: none;">info@coppergiant.com</a> &bull; <a href="https://coppergiant.com/" style="color: #d1d5db; text-decoration: none;">coppergiant.com</a>
                        </td>
                      </tr>
                      <tr>
                        <td align="center" style="padding-top: 18px; font-family: 'Inter', Arial, sans-serif; font-size: 11px; color: rgba(255,255,255,0.35); line-height: 1.5;">
                          You are receiving this update because you subscribed at coppergiant.com<br>
                          <a href="{{ unsubscribe }}" style="color: #EE2A35; text-decoration: underline; font-weight: 600;">Unsubscribe</a> | <a href="{{ update_profile }}" style="color: #EE2A35; text-decoration: underline; font-weight: 600;">Update preferences</a>
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return { html: wrappedHtml, inferredSubject, alreadyHadOfficialWrapper: false };
}

export async function createBrevoMailingCampaign(params: {
  rawHtml: string;
  subject?: string;
  name?: string;
  listIds?: number[];
  scheduledAtColombia?: string;
}) {
  const { html, inferredSubject, alreadyHadOfficialWrapper } = wrapWithCopperOfficialHeaderFooter(
    params.rawHtml,
    params.subject
  );
  const subject = params.subject?.trim() || inferredSubject;
  const name = params.name?.trim() || `Slack Blast — ${subject.slice(0, 65)}`;
  const listIds = params.listIds?.length ? params.listIds : [3];
  const scheduledAtIso = parseColombiaDateTimeToIso(params.scheduledAtColombia);

  const payload: Record<string, any> = {
    name,
    subject,
    sender: { name: 'Equipo Copper Giant', email: 'info@coppergiant.com' },
    type: 'classic',
    htmlContent: html,
    recipients: { listIds },
  };
  if (scheduledAtIso) {
    payload.scheduledAt = scheduledAtIso;
  }

  const created = await brevoFetch('/emailCampaigns', 'POST', payload);
  const details = await brevoFetch(`/emailCampaigns/${created.id}`, 'GET');

  return {
    id: created.id,
    name: details.name,
    subject: details.subject,
    status: details.status,
    scheduledAt: details.scheduledAt || null,
    listIds: details.recipients?.listIds || listIds,
    officialHeaderFooterApplied: true,
    alreadyHadOfficialWrapper,
    htmlLength: html.length,
  };
}

export async function scheduleOrUpdateBrevoCampaign(params: {
  campaignId: number;
  scheduledAtColombia?: string;
  subject?: string;
  rawHtml?: string;
  status?: 'queued' | 'suspended';
  sendNow?: boolean;
}) {
  const current = await brevoFetch(`/emailCampaigns/${params.campaignId}`, 'GET');
  const updatePayload: Record<string, any> = {};
  if (params.subject?.trim()) updatePayload.subject = params.subject.trim();
  if (params.rawHtml?.trim()) {
    const { html } = wrapWithCopperOfficialHeaderFooter(params.rawHtml, params.subject);
    updatePayload.htmlContent = html;
  }
  const scheduledAtIso = parseColombiaDateTimeToIso(params.scheduledAtColombia);
  if (scheduledAtIso) updatePayload.scheduledAt = scheduledAtIso;

  if (Object.keys(updatePayload).length > 0) {
    await brevoFetch(`/emailCampaigns/${params.campaignId}`, 'PUT', updatePayload);
  }
  if (params.sendNow) {
    await brevoFetch(`/emailCampaigns/${params.campaignId}/sendNow`, 'POST');
  } else if (params.status === 'suspended' && current?.status !== 'draft') {
    await brevoFetch(`/emailCampaigns/${params.campaignId}/status`, 'PUT', { status: 'suspended' });
  } else if (params.status === 'queued' && current?.status === 'suspended') {
    await brevoFetch(`/emailCampaigns/${params.campaignId}/status`, 'PUT', { status: 'queued' });
  }

  const details = await brevoFetch(`/emailCampaigns/${params.campaignId}`, 'GET');
  return {
    id: details.id,
    name: details.name,
    subject: details.subject,
    status: details.status,
    scheduledAt: details.scheduledAt || null,
    listIds: details.recipients?.listIds || [],
  };
}

export async function listBrevoCampaigns(limit = 8): Promise<BrevoCampaignSummary[]> {
  const data = await brevoFetch(`/emailCampaigns?limit=${limit}&sort=desc`, 'GET');
  return (data?.campaigns || []).map((c: any) => ({
    id: c.id,
    name: c.name,
    subject: c.subject,
    status: c.status,
    scheduledAt: c.scheduledAt || undefined,
    listIds: c.recipients?.listIds || undefined,
  }));
}

export async function sendBrevoTestEmail(campaignId: number, emails: string[]) {
  await brevoFetch(`/emailCampaigns/${campaignId}/sendTest`, 'POST', { emailTo: emails });
  return { ok: true, campaignId, sentTo: emails };
}
