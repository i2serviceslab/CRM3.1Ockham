import { prisma } from '@/lib/prisma';
import { COPPER_GIANT_TENANT_ID } from '@/lib/auth';
import { uploadSlackFile } from '@/lib/slack-client';

async function saveApolloMediaRecord(filename: string, mimeType: string, size: number, summary: string) {
  try {
    let folder = await prisma.mediaFolder.findFirst({ where: { name: 'Apollo Estudio Visual' } });
    if (!folder) {
      folder = await prisma.mediaFolder.create({
        data: { name: 'Apollo Estudio Visual', color: '#F59E0B', isSystem: true, tenantId: COPPER_GIANT_TENANT_ID },
      });
    }
    await prisma.mediaFile.create({
      data: {
        tenantId: COPPER_GIANT_TENANT_ID,
        folderId: folder.id,
        name: filename,
        originalName: filename,
        url: '',
        mimeType,
        size,
        aiCategory: 'Apollo Visual',
        aiSummary: summary.slice(0, 500),
      },
    });
  } catch {}
}

/** Genera o edita una imagen usando Nano Banana 3 (con fallback a gemini-3-pro-image / gemini-2.5-flash-image) */
export async function generateOrEditImageNanoBanana(params: {
  prompt: string;
  inputImageBuffer?: Buffer;
  inputMimeType?: string;
  channel: string;
  threadTs?: string;
  requester: string;
}) {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return { ok: false, error: 'GEMINI_API_KEY no configurada.' };

  const models = ['gemini-nano-banana-3', 'gemini-3-pro-image', 'gemini-2.5-flash-image'];
  const parts: any[] = [{ text: params.prompt }];
  if (params.inputImageBuffer) {
    parts.push({
      inlineData: {
        mimeType: params.inputMimeType || 'image/png',
        data: params.inputImageBuffer.toString('base64'),
      },
    });
  }

  let lastError = '';
  for (const model of models) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts }],
            generationConfig: { responseModalities: ['TEXT', 'IMAGE'] },
          }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        lastError = `${model} (${res.status}): ${data?.error?.message || 'error'}`;
        continue;
      }

      const respParts: any[] = data?.candidates?.[0]?.content?.parts || [];
      const imgPart = respParts.find((p) => p?.inlineData?.data);
      const textNote = respParts.filter((p) => p?.text).map((p) => p.text).join('\n').trim();

      if (!imgPart?.inlineData?.data) {
        lastError = `${model}: no devolvió imagen (${textNote.slice(0, 120) || 'sin datos'})`;
        continue;
      }

      const mime = String(imgPart.inlineData.mimeType || 'image/png');
      const ext = mime.includes('jpeg') || mime.includes('jpg') ? 'jpg' : mime.includes('webp') ? 'webp' : 'png';
      const filename = `Apollo_${new Date().toISOString().slice(0, 10)}_${Date.now().toString().slice(-5)}.${ext}`;
      const buf = Buffer.from(imgPart.inlineData.data, 'base64');

      const up = await uploadSlackFile({
        channel: params.channel,
        threadTs: params.threadTs,
        filename,
        contentBuffer: buf,
        title: filename,
        initialComment: `🎨 Imagen generada por *☀️ Apollo* (${model}) para *${params.requester}*.`,
      });

      await saveApolloMediaRecord(filename, mime, buf.length, params.prompt);

      return {
        ok: up.ok,
        modelUsed: model,
        filename,
        bytes: buf.length,
        note: textNote || undefined,
        uploadError: up.error,
      };
    } catch (e: any) {
      lastError = `${model}: ${e?.message}`;
    }
  }

  return { ok: false, error: `No se pudo generar la imagen: ${lastError}` };
}

/** Genera video con Veo (usa VEO_API_KEY o GEMINI_API_KEY) y lo sube al hilo de Slack */
export async function generateVideoWithVeo(params: {
  prompt: string;
  inputImageBuffer?: Buffer;
  inputMimeType?: string;
  aspectRatio?: string;
  channel: string;
  threadTs?: string;
  requester: string;
}) {
  const apiKey = (process.env.VEO_API_KEY || process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return { ok: false, error: 'Ni VEO_API_KEY ni GEMINI_API_KEY están configuradas.' };

  const veoModels = ['veo-3.0-generate-preview', 'veo-2.0-generate-001'];
  let operationName = '';
  let usedModel = '';
  let lastError = '';

  for (const model of veoModels) {
    try {
      const instance: any = { prompt: params.prompt };
      if (params.inputImageBuffer) {
        instance.image = {
          bytesBase64Encoded: params.inputImageBuffer.toString('base64'),
          mimeType: params.inputMimeType || 'image/png',
        };
      }
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:predictLongRunning?key=${apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            instances: [instance],
            parameters: {
              aspectRatio: params.aspectRatio || '16:9',
            },
          }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.name) {
        lastError = `${model} (${res.status}): ${data?.error?.message || 'no habilitado en esta API key'}`;
        continue;
      }
      operationName = String(data.name);
      usedModel = model;
      break;
    } catch (e: any) {
      lastError = `${model}: ${e?.message}`;
    }
  }

  if (!operationName) {
    return {
      ok: false,
      veoNotEnabledOnKey: true,
      error: `Veo aún no está habilitado en la API key actual (${lastError}). Activa Veo en Google AI Studio / Vertex AI o agrega VEO_API_KEY en EasyPanel.`,
    };
  }

  // Poll up to ~90s for video completion
  let videoUri = '';
  for (let i = 0; i < 18; i++) {
    await new Promise((r) => setTimeout(r, 5000));
    const poll = await fetch(`https://generativelanguage.googleapis.com/v1beta/${operationName}?key=${apiKey}`)
      .then((r) => r.json())
      .catch(() => null);
    if (poll?.done) {
      videoUri =
        poll?.response?.generateVideoResponse?.generatedSamples?.[0]?.video?.uri ||
        poll?.response?.videos?.[0]?.uri ||
        '';
      if (!videoUri && poll?.error?.message) {
        return { ok: false, error: `Veo falló al renderizar: ${poll.error.message}` };
      }
      break;
    }
  }

  if (!videoUri) {
    return { ok: false, error: `Veo sigue procesando la operación (${operationName}). Reintenta en 1 minuto.` };
  }

  const sep = videoUri.includes('?') ? '&' : '?';
  const dlRes = await fetch(`${videoUri}${sep}key=${apiKey}`);
  if (!dlRes.ok) {
    return { ok: false, error: `No se pudo descargar el MP4 de Veo (HTTP ${dlRes.status}).` };
  }
  const buf = Buffer.from(await dlRes.arrayBuffer());
  const filename = `Apollo_Veo_${new Date().toISOString().slice(0, 10)}_${Date.now().toString().slice(-5)}.mp4`;

  const up = await uploadSlackFile({
    channel: params.channel,
    threadTs: params.threadTs,
    filename,
    contentBuffer: buf,
    title: filename,
    initialComment: `🎬 Video generado por *☀️ Apollo* (${usedModel}) para *${params.requester}*.`,
  });

  await saveApolloMediaRecord(filename, 'video/mp4', buf.length, params.prompt);

  return { ok: up.ok, modelUsed: usedModel, filename, bytes: buf.length, uploadError: up.error };
}
