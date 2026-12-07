import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';

export async function GET(request: Request) {
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const timeframe = searchParams.get('timeframe') || 'ALL';

    let createdCutoff: Date | undefined;
    const now = new Date();
    if (timeframe === '30D') {
      createdCutoff = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    } else if (timeframe === '90D') {
      createdCutoff = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
    } else if (timeframe === 'YTD') {
      createdCutoff = new Date(now.getFullYear(), 0, 1);
    }

    const whereClause = createdCutoff ? { createdAt: { gte: createdCutoff } } : {};

    const [contacts, interactionsCount, voiceCount, docsCount, cardsCount] = await Promise.all([
      prisma.contact.findMany({
        where: whereClause,
        select: {
          investorType: true,
          stage: true,
          location: true,
          city: true,
          country: true,
          email: true,
          leadScore: true,
        },
      }),
      prisma.interaction.count(),
      prisma.voiceNote.count(),
      prisma.document.count(),
      prisma.businessCard.count(),
    ]);

    const totalContacts = contacts.length;
    let peCount = 0;
    let familyCount = 0;
    let hnwCount = 0;
    let advisorCount = 0;
    let scoreSum = 0;

    const locationGroups = [
      { label: '🇨🇦 Vancouver & Toronto', keys: ['vancouver', 'toronto', 'canada', 'calgary', 'montreal', 'ontario'], domainSuffixes: ['.ca'], color: 'text-sky-400', desc: 'Principal hub de fondos de minería en Canadá.', count: 0 },
      { label: '🇺🇸 New York & Boston', keys: ['new york', 'boston', 'usa', 'united states', 'chicago', 'denver', 'san francisco', 'miami', 'nyc'], domainSuffixes: ['.us'], color: 'text-emerald-400', desc: 'Institucionales y Private Equity de EE. UU.', count: 0 },
      { label: '🇬🇧 Londres & Europa', keys: ['london', 'uk', 'united kingdom', 'europe', 'zurich', 'geneva', 'switzerland', 'frankfurt', 'germany'], domainSuffixes: ['.co.uk', '.uk', '.ch', '.de', '.eu', '.fr'], color: 'text-amber-400', desc: 'Bolsa de Valores e Inversionistas de Reino Unido y Europa.', count: 0 },
      { label: '🇨🇴 Colombia & LatAm', keys: ['colombia', 'bogota', 'medellin', 'mocoa', 'latam', 'mexico', 'brazil', 'chile', 'peru'], domainSuffixes: ['.co', '.com.co', '.mx', '.cl', '.pe', '.br'], color: 'text-purple-400', desc: 'Aliados regionales y locales.', count: 0 },
    ];

    let contactsWithLocation = 0;

    let deckSentCount = 0;
    let meetingCount = 0;
    let activeFollowupCount = 0;
    let committedCount = 0;

    for (const c of contacts) {
      const it = (c.investorType || '').toLowerCase();
      if (it.includes('pe') || it.includes('institutional') || it.includes('fund') || it.includes('banker') || it.includes('broker')) {
        peCount++;
      } else if (it.includes('family') || it.includes('office')) {
        familyCount++;
      } else if (it.includes('hnw') || it.includes('retail') || it.includes('shareholder') || it.includes('met in person') || it.includes('conference')) {
        hnwCount++;
      } else {
        advisorCount++;
      }

      scoreSum += c.leadScore || 70;

      const stage = (c.stage || '').toLowerCase();
      if (['deck sent', 'presentation sent', 'presentacion enviada', 'interested - early'].includes(stage)) deckSentCount++;
      if (stage.includes('meeting') || stage.includes('reunion') || stage.includes('call')) meetingCount++;
      if (stage.includes('follow') || stage.includes('interested') || stage.includes('active')) activeFollowupCount++;
      if (stage.includes('commit') || stage.includes('aliado') || stage.includes('close') || stage.includes('shareholder')) committedCount++;

      const locText = `${c.location || ''} ${c.city || ''} ${c.country || ''}`.toLowerCase().trim();
      const emailDomain = ((c.email || '').split('@')[1] || '').toLowerCase().trim();
      if (locText || emailDomain) {
        for (const g of locationGroups) {
          const hitText = g.keys.some((k) => new RegExp(`\\b${k.replace('.', '\\.')}\\b`, 'i').test(locText));
          const hitDomain = g.domainSuffixes.some((suf) => emailDomain.endsWith(suf));
          if (hitText || hitDomain) {
            g.count++;
            contactsWithLocation++;
            break;
          }
        }
      }
    }

    const totalComp = Math.max(1, peCount + familyCount + hnwCount + advisorCount);
    const geoBase = Math.max(1, contactsWithLocation);

    return NextResponse.json({
      success: true,
      timeframe,
      totalContacts,
      totalActivities: interactionsCount + voiceCount,
      totalDocs: docsCount + cardsCount,
      avgScore: totalContacts > 0 ? Math.round(scoreSum / totalContacts) : 0,
      composition: {
        peCount,
        familyCount,
        hnwCount,
        advisorCount,
        pePct: Math.round((peCount / totalComp) * 100),
        familyPct: Math.round((familyCount / totalComp) * 100),
        hnwPct: Math.round((hnwCount / totalComp) * 100),
        advisorPct: Math.round((advisorCount / totalComp) * 100),
      },
      geoData: locationGroups.map((g) => ({
        label: g.label,
        color: g.color,
        desc: g.desc,
        count: g.count,
        pct: contactsWithLocation > 0 ? Math.round((g.count / geoBase) * 100) : 0,
      })),
      pipelineData: [
        { stage: 'Primer Contacto', count: totalContacts, color: 'bg-sky-500', percentage: 100 },
        { stage: 'Presentación / Deck Enviado', count: deckSentCount, color: 'bg-purple-500', percentage: totalContacts > 0 ? Math.round((deckSentCount / totalContacts) * 100) : 0 },
        { stage: 'Reunión Agendada', count: meetingCount, color: 'bg-amber-500', percentage: totalContacts > 0 ? Math.round((meetingCount / totalContacts) * 100) : 0 },
        { stage: 'Seguimiento Activo', count: activeFollowupCount, color: 'bg-emerald-500', percentage: totalContacts > 0 ? Math.round((activeFollowupCount / totalContacts) * 100) : 0 },
        { stage: 'Aliado Estratégico / Accionista', count: committedCount, color: 'bg-teal-400', percentage: totalContacts > 0 ? Math.round((committedCount / totalContacts) * 100) : 0 },
      ],
    });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
