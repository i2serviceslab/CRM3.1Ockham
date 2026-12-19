import { NextResponse } from 'next/server';
import { verifySlackSignature } from '@/lib/slack-client';
import { handleSlackMemberOnboarding, handleSlackMessageEvent, handleSlackReaction } from '@/lib/slack-copilot';

const processedEvents = new Set<string>();

export async function POST(request: Request) {
  try {
    const rawBody = await request.text();
    const timestamp = request.headers.get('x-slack-request-timestamp');
    const signature = request.headers.get('x-slack-signature');

    if (!verifySlackSignature(rawBody, timestamp, signature)) {
      return NextResponse.json({ ok: false, error: 'Invalid Slack signature' }, { status: 401 });
    }

    let body: any = {};
    try {
      body = rawBody ? JSON.parse(rawBody) : {};
    } catch {
      return NextResponse.json({ ok: false, error: 'Invalid JSON' }, { status: 400 });
    }

    // 1. Slack Events API URL Verification Challenge
    if (body?.type === 'url_verification' && body?.challenge) {
      return NextResponse.json({ challenge: body.challenge });
    }

    // 2. Event Callback
    if (body?.type === 'event_callback' && body?.event) {
      const event = body.event;
      const eventId = String(body.event_id || event.client_msg_id || event.ts || '');

      const isMioChannel = String(event.channel || '') === (process.env.SLACK_MIO_CHANNEL_ID || 'C0CU1GSC814');
      const isOlimpoSelf = event.bot_id === 'B0CSE0R8Z6W' || event.user === 'U0CSC73PJ6S';
      if (isOlimpoSelf) {
        return NextResponse.json({ ok: true });
      }
      if ((event.bot_id || event.subtype === 'bot_message') && !isMioChannel) {
        return NextResponse.json({ ok: true });
      }
      if (event.type === 'message' && event.subtype && event.subtype !== 'file_share' && !(isMioChannel && event.subtype === 'bot_message')) {
        return NextResponse.json({ ok: true });
      }
      if (eventId && processedEvents.has(eventId)) {
        return NextResponse.json({ ok: true });
      }
      if (eventId) {
        processedEvents.add(eventId);
        if (processedEvents.size > 500) {
          const first = processedEvents.values().next().value;
          if (first) processedEvents.delete(first);
        }
      }

      if (event.type === 'team_join' || event.type === 'member_joined_channel') {
        const uid = typeof event.user === 'string' ? event.user : event.user?.id;
        if (uid) {
          setImmediate(() => {
            handleSlackMemberOnboarding(uid).catch((err) => console.error('[Slack Onboarding] Error:', err));
          });
        }
        return NextResponse.json({ ok: true });
      }

      if (event.type === 'reaction_added') {
        setImmediate(() => {
          handleSlackReaction(event).catch((err) => console.error('[Slack Reaction] Error:', err));
        });
        return NextResponse.json({ ok: true });
      }

      if (event.type === 'app_mention' || event.type === 'message') {
        console.log('[Slack Webhook] Dispatching', event.type, 'channel:', event.channel, 'user:', event.user, 'files:', Array.isArray(event.files) ? event.files.length : 0);
        setImmediate(() => {
          handleSlackMessageEvent(event).catch((err) => console.error('[Slack Message] Error:', err));
        });
        return NextResponse.json({ ok: true });
      }
    }

    return NextResponse.json({ ok: true });
  } catch (error: any) {
    return NextResponse.json({ ok: false, error: error?.message }, { status: 500 });
  }
}
