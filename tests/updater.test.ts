import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const updater = require('../electron/updater.cjs');

function mockRes({
  ok = true,
  status = 200,
  url = '',
  headers = {} as Record<string, string>,
  jsonBody = null as unknown,
  textBody = '',
}) {
  const lowerHeaders = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    ok,
    status,
    url,
    headers: {
      get(name: string) {
        return lowerHeaders.get(name.toLowerCase()) ?? null;
      },
    },
    async json() {
      return jsonBody;
    },
    async text() {
      return textBody;
    },
  };
}

describe('atualizador automático (electron/updater.cjs)', () => {
  it('compara versões semânticas corretamente com ou sem prefixo v', () => {
    assert.equal(updater.newer('v1.1.39', '1.1.31'), true);
    assert.equal(updater.newer('1.2.0', '1.1.99'), true);
    assert.equal(updater.newer('v1.1.39', '1.1.39'), false);
    assert.equal(updater.newer('1.1.30', '1.1.31'), false);
  });

  it('resolve atualização via github.com/releases/latest sem depender da api.github.com (imune ao 403)', async () => {
    const calls: string[] = [];
    const fetchImpl = async (url: string, init?: { method?: string }) => {
      calls.push(`${init?.method || 'GET'} ${url}`);
      if (url === 'https://github.com/PedroBomba01/vertice/releases/latest') {
        return mockRes({
          url: 'https://github.com/PedroBomba01/vertice/releases/tag/v1.1.39',
          headers: { 'content-type': 'application/json; charset=utf-8' },
          jsonBody: { id: 123, tag_name: 'v1.1.39' },
        });
      }
      if (url === 'https://github.com/PedroBomba01/vertice/releases/download/v1.1.39/Vertice-Setup-1.1.39.exe' && init?.method === 'HEAD') {
        return mockRes({
          headers: { 'content-length': '125976067' },
        });
      }
      if (url === 'https://raw.githubusercontent.com/PedroBomba01/vertice/v1.1.39/release-notes.md') {
        return mockRes({
          textBody: '- Correção do erro 403 nas atualizações.',
        });
      }
      // Se chegasse na api.github.com, devolveria 403
      return mockRes({ ok: false, status: 403, headers: { 'x-ratelimit-remaining': '0' } });
    };

    const rel = await updater.fetchLatestRelease({
      fetchImpl,
      repo: 'PedroBomba01/vertice',
      appVersion: '1.1.31',
    });

    assert.equal(rel.tag, 'v1.1.39');
    assert.equal(rel.version, '1.1.39');
    assert.equal(rel.asset.name, 'Vertice-Setup-1.1.39.exe');
    assert.equal(rel.asset.url, 'https://github.com/PedroBomba01/vertice/releases/download/v1.1.39/Vertice-Setup-1.1.39.exe');
    assert.equal(rel.asset.size, 125976067);
    assert.ok(rel.notes.includes('Correção do erro 403'));
    assert.ok(calls.every((c) => !c.includes('api.github.com')));
  });

  it('extrai a versão pela URL redirecionada caso o github.com devolva HTML em vez de JSON', async () => {
    const fetchImpl = async (url: string, init?: { method?: string }) => {
      if (url.endsWith('/releases/latest')) {
        return mockRes({
          url: 'https://github.com/PedroBomba01/vertice/releases/tag/v1.1.39',
          headers: { 'content-type': 'text/html; charset=utf-8' },
          textBody: '<html></html>',
        });
      }
      if (init?.method === 'HEAD') {
        return mockRes({ ok: false, status: 404 });
      }
      if (url.includes('/releases/expanded_assets/v1.1.39')) {
        return mockRes({
          textBody: '<a href="/PedroBomba01/vertice/releases/download/v1.1.39/Vertice-Setup-1.1.39.exe">exe</a>',
        });
      }
      return mockRes({ ok: false, status: 404 });
    };

    const rel = await updater.fetchLatestRelease({
      fetchImpl,
      repo: 'PedroBomba01/vertice',
      appVersion: '1.1.31',
    });

    assert.equal(rel.version, '1.1.39');
    assert.equal(rel.asset.url, 'https://github.com/PedroBomba01/vertice/releases/download/v1.1.39/Vertice-Setup-1.1.39.exe');
  });

  it('usa API customizada diretamente quando VERTICE_UPDATE_API está definido e traduz erro 403 em português claro', async () => {
    const fetchImpl = async (url: string) => {
      if (url === 'http://127.0.0.1:9999/repos/PedroBomba01/vertice/releases/latest') {
        return mockRes({
          ok: false,
          status: 403,
          headers: { 'x-ratelimit-remaining': '0' },
        });
      }
      throw new Error('URL inesperada: ' + url);
    };

    await assert.rejects(
      () =>
        updater.fetchLatestRelease({
          fetchImpl,
          repo: 'PedroBomba01/vertice',
          appVersion: '1.1.31',
          apiBase: 'http://127.0.0.1:9999',
          customApi: true,
        }),
      /Limite temporário do GitHub atingido/,
    );
  });
});
