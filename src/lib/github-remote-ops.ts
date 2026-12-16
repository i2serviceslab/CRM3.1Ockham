export type RemoteRepoKey = 'web' | 'crm';

const REPO_MAP: Record<RemoteRepoKey, { owner: string; repo: string; branch: string; label: string }> = {
  web: {
    owner: 'i2serviceslab',
    repo: 'Repowebcopper',
    branch: 'main',
    label: 'coppergiant.com (Repowebcopper)',
  },
  crm: {
    owner: 'i2serviceslab',
    repo: 'CRM3.1Ockham',
    branch: 'main',
    label: 'CopperCRM (CRM3.1Ockham)',
  },
};

function getGitHubHeaders() {
  const token = (process.env.GITHUB_TOKEN || '').trim();
  if (!token) {
    throw new Error('GITHUB_TOKEN no está configurado en el servidor.');
  }
  return {
    Authorization: `token ${token}`,
    Accept: 'application/vnd.github.v3+json',
    'User-Agent': 'CopperGiant-Olimpo-Copilot',
  };
}

function resolveRepo(repoKey: string) {
  const key = (String(repoKey || 'web').toLowerCase() === 'crm' ? 'crm' : 'web') as RemoteRepoKey;
  return { key, ...REPO_MAP[key] };
}

export async function githubListFiles(repoKey: string, dirPath = '') {
  const { owner, repo, branch, label } = resolveRepo(repoKey);
  const cleanPath = String(dirPath || '').replace(/^\/+|\/+$/g, '');
  const url = `https://api.github.com/repos/${owner}/${repo}/contents/${cleanPath}?ref=${branch}`;
  const res = await fetch(url, { headers: getGitHubHeaders(), cache: 'no-store' });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    return { ok: false, error: `GitHub ${res.status}: ${txt.slice(0, 200)}` };
  }
  const data = await res.json();
  if (!Array.isArray(data)) {
    return { ok: true, repo: label, path: cleanPath, type: 'file', size: data.size };
  }
  return {
    ok: true,
    repo: label,
    path: cleanPath || '/',
    entries: data.slice(0, 80).map((item: any) => ({
      name: item.name,
      path: item.path,
      type: item.type,
      size: item.size,
    })),
  };
}

export async function githubReadFile(repoKey: string, filePath: string, startLine?: number, endLine?: number) {
  const { owner, repo, branch, label } = resolveRepo(repoKey);
  const cleanPath = String(filePath || '').replace(/^\/+/, '');
  if (!cleanPath) return { ok: false, error: 'filePath es requerido.' };

  const url = `https://api.github.com/repos/${owner}/${repo}/contents/${cleanPath}?ref=${branch}`;
  const res = await fetch(url, { headers: getGitHubHeaders(), cache: 'no-store' });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    return { ok: false, error: `GitHub ${res.status}: ${txt.slice(0, 200)}` };
  }
  const data = await res.json();
  if (!data?.content) {
    return { ok: false, error: 'El archivo no tiene contenido legible o es demasiado grande.' };
  }

  const fullText = Buffer.from(String(data.content).replace(/\n/g, ''), 'base64').toString('utf8');
  const lines = fullText.split('\n');
  const start = Math.max(1, Number(startLine || 1));
  const end = Math.min(lines.length, Number(endLine || Math.min(lines.length, start + 199)));
  const slice = lines
    .slice(start - 1, end)
    .map((line, i) => `${start + i}: ${line}`)
    .join('\n');

  return {
    ok: true,
    repo: label,
    path: cleanPath,
    sha: data.sha,
    totalLines: lines.length,
    range: `${start}-${end}`,
    content: slice.slice(0, 14000),
  };
}

export async function githubPatchFile(params: {
  repoKey: string;
  filePath: string;
  target?: string;
  replacement: string;
  commitMessage: string;
  mode?: 'patch' | 'overwrite';
}) {
  const { owner, repo, branch, label } = resolveRepo(params.repoKey);
  const cleanPath = String(params.filePath || '').replace(/^\/+/, '');
  if (!cleanPath) return { ok: false, error: 'filePath es requerido.' };
  if (!params.commitMessage?.trim()) return { ok: false, error: 'commitMessage es requerido.' };

  const headers = getGitHubHeaders();
  const url = `https://api.github.com/repos/${owner}/${repo}/contents/${cleanPath}?ref=${branch}`;
  const getRes = await fetch(url, { headers, cache: 'no-store' });

  let currentSha: string | undefined;
  let currentContent = '';
  if (getRes.ok) {
    const existing = await getRes.json();
    currentSha = existing.sha;
    currentContent = Buffer.from(String(existing.content || '').replace(/\n/g, ''), 'base64').toString('utf8');
  } else if (getRes.status !== 404) {
    const txt = await getRes.text().catch(() => '');
    return { ok: false, error: `Error leyendo ${cleanPath} (${getRes.status}): ${txt.slice(0, 200)}` };
  }

  let nextContent: string;
  if (params.mode === 'overwrite' || !currentSha) {
    nextContent = String(params.replacement ?? '');
  } else {
    const target = String(params.target ?? '');
    if (!target) {
      return { ok: false, error: 'Para mode="patch" debes enviar "target" con el texto exacto a reemplazar.' };
    }
    const occurrences = currentContent.split(target).length - 1;
    if (occurrences === 0) {
      return {
        ok: false,
        error: `No se encontró el bloque "target" exacto en ${cleanPath}. Lee el archivo primero con github_read_file.`,
      };
    }
    if (occurrences > 1) {
      return {
        ok: false,
        error: `El bloque "target" aparece ${occurrences} veces en ${cleanPath}. Incluye más contexto alrededor para que sea único.`,
      };
    }
    nextContent = currentContent.replace(target, String(params.replacement ?? ''));
  }

  if (currentSha && nextContent === currentContent) {
    return { ok: true, unchanged: true, repo: label, path: cleanPath, message: 'Sin cambios respecto a main.' };
  }

  // #19 Pre-commit validation for JSON / HTML files
  if (/\.json$/i.test(cleanPath)) {
    try {
      JSON.parse(nextContent);
    } catch (e: any) {
      return { ok: false, error: `Validación JSON fallida antes de commit en ${cleanPath}: ${e?.message}` };
    }
  } else if (/\.html?$/i.test(cleanPath)) {
    const ldBlocks = Array.from(nextContent.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi));
    for (const blk of ldBlocks) {
      try {
        JSON.parse(blk[1].trim());
      } catch (e: any) {
        return { ok: false, error: `Validación JSON-LD fallida en ${cleanPath}: ${e?.message}` };
      }
    }
    if (nextContent.includes('<html') && !nextContent.includes('</html>')) {
      return { ok: false, error: `Validación HTML fallida en ${cleanPath}: falta etiqueta de cierre </html>.` };
    }
  }

  const putUrl = `https://api.github.com/repos/${owner}/${repo}/contents/${cleanPath}`;
  const putRes = await fetch(putUrl, {
    method: 'PUT',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: params.commitMessage.trim(),
      content: Buffer.from(nextContent, 'utf8').toString('base64'),
      branch,
      ...(currentSha ? { sha: currentSha } : {}),
    }),
  });

  if (!putRes.ok) {
    const txt = await putRes.text().catch(() => '');
    return { ok: false, error: `Error haciendo commit en GitHub (${putRes.status}): ${txt.slice(0, 240)}` };
  }

  const putData = await putRes.json();
  return {
    ok: true,
    repo: label,
    path: cleanPath,
    commitSha: putData?.commit?.sha,
    commitUrl: putData?.commit?.html_url,
    message: params.commitMessage.trim(),
  };
}

export async function githubUploadBinary(params: {
  repoKey: string;
  filePath: string;
  buffer: Buffer;
  commitMessage: string;
}) {
  const { owner, repo, branch, label } = resolveRepo(params.repoKey);
  const cleanPath = String(params.filePath || '').replace(/^\/+/, '');
  if (!cleanPath) return { ok: false, error: 'filePath es requerido.' };

  const headers = getGitHubHeaders();
  const url = `https://api.github.com/repos/${owner}/${repo}/contents/${cleanPath}?ref=${branch}`;
  const getRes = await fetch(url, { headers, cache: 'no-store' });

  let currentSha: string | undefined;
  if (getRes.ok) {
    const existing = await getRes.json();
    currentSha = existing.sha;
  } else if (getRes.status !== 404) {
    const txt = await getRes.text().catch(() => '');
    return { ok: false, error: `Error consultando ${cleanPath} (${getRes.status}): ${txt.slice(0, 200)}` };
  }

  const putUrl = `https://api.github.com/repos/${owner}/${repo}/contents/${cleanPath}`;
  const putRes = await fetch(putUrl, {
    method: 'PUT',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: params.commitMessage.trim(),
      content: params.buffer.toString('base64'),
      branch,
      ...(currentSha ? { sha: currentSha } : {}),
    }),
  });

  if (!putRes.ok) {
    const txt = await putRes.text().catch(() => '');
    return { ok: false, error: `Error subiendo binario a GitHub (${putRes.status}): ${txt.slice(0, 240)}` };
  }

  const putData = await putRes.json();
  return {
    ok: true,
    repo: label,
    path: cleanPath,
    bytes: params.buffer.length,
    commitSha: putData?.commit?.sha,
    commitUrl: putData?.commit?.html_url,
    message: params.commitMessage.trim(),
  };
}

export async function triggerEasyPanelDeploy(target: string) {
  const key = String(target || 'web').toLowerCase() === 'crm' ? 'crm' : 'web';
  const webhookUrl =
    key === 'crm'
      ? (process.env.EASYPANEL_DEPLOY_WEBHOOK_CRM || '').trim()
      : (process.env.EASYPANEL_DEPLOY_WEBHOOK_WEB || '').trim();

  if (!webhookUrl) {
    return {
      ok: false,
      target: key,
      error: `EASYPANEL_DEPLOY_WEBHOOK_${key.toUpperCase()} no está configurado. El commit quedó en GitHub, pero falta el webhook de EasyPanel para disparar el build.`,
    };
  }

  const res = await fetch(webhookUrl, { method: 'POST', cache: 'no-store' });
  const body = await res.text().catch(() => '');
  return {
    ok: res.ok,
    target: key,
    status: res.status,
    response: body.slice(0, 200),
  };
}
