import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const pci = require('../electron/pci.cjs');

describe('parser do PCI Concursos (electron/pci.cjs)', () => {
  it('decodifica entidades HTML e acentos em português', () => {
    assert.equal(
      pci.decodeEntities('Pol&iacute;cia Militar &ndash; SP: 2.000 vagas &amp; sal&aacute;rio R&#36; 4.852'),
      'Polícia Militar – SP: 2.000 vagas & salário R$ 4.852',
    );
  });

  it('extrai data, hora e timestamp ISO de metadados publicados', () => {
    const html = '<script type="application/ld+json">{"datePublished":"2026-12-08T14:35:00-03:00"}</script>';
    const pub = pci.parsePciPublished(html);
    assert.ok(pub);
    assert.equal(pub.date, '08/12/2026');
    assert.equal(pub.time, '14:35');
    assert.equal(pub.publishedAt, Date.parse('2026-12-08T14:35:00-03:00'));
  });

  it('captura datas em blocos <h2 class="principal"> inclusive sob Turnstile (data-noticia)', () => {
    const html = `
      <h2 class="principal">08/12/2026</h2>
      <ul>
        <li data-noticia="123456"><a class="n123456" href="/noticias/cbmerj-rj-abre-edital">CBMERJ - RJ abre concurso com 800 vagas</a></li>
        <li data-noticia="123457"><span>Carregando item protegido</span></li>
      </ul>
      <h2 class="principal">07/12/2026</h2>
      <ul>
        <li><a class="n123450" href="https://www.pciconcursos.com.br/noticias/pmsp-soldado">PMSP abre edital de concurso para soldado</a></li>
      </ul>
    `;
    const { dateBySlug, dateById } = pci.extractPciDates(html);
    assert.equal(dateBySlug.get('cbmerj-rj-abre-edital'), '08/12/2026');
    assert.equal(dateBySlug.get('pmsp-soldado'), '07/12/2026');
    assert.equal(dateById.get('123456'), '08/12/2026');
    assert.equal(dateById.get('123457'), '08/12/2026');
    assert.equal(dateById.get('123450'), '07/12/2026');
  });

  it('extrai âncoras válidas, ignora links de região e deduplica por slug/id', () => {
    const html = `
      <a href="/noticias/sudeste">Notícias da Região Sudeste do Brasil</a>
      <a class="n991" href="/noticias/cbmerj-abre-concurso-2026">CBMERJ - RJ abre concurso público para bombeiros</a>
      <a class="n991" href="https://www.pciconcursos.com.br/noticias/cbmerj-abre-concurso-2026">CBMERJ - RJ abre concurso público para bombeiros</a>
    `;
    const icons = new Map([['991', 'https://cdn.example.com/cbmerj.png']]);
    const dateById = new Map([['991', '08/12/2026']]);
    const items = pci.parsePciAnchors([html], { icons, dateById });
    assert.equal(items.length, 1);
    assert.equal(items[0].id, '991');
    assert.equal(items[0].slug, 'cbmerj-abre-concurso-2026');
    assert.equal(items[0].date, '08/12/2026');
    assert.equal(items[0].image, 'https://cdn.example.com/cbmerj.png');
  });

  it('ordena notícias sempre da mais recente para a mais antiga', () => {
    const a = { id: '10', date: '06/12/2026', time: '18:00' };
    const b = { id: '12', date: '08/12/2026', time: '09:15' };
    const c = { id: '11', date: '08/12/2026', time: '14:40' };
    const sorted = [a, b, c].sort((x, y) => pci.newsSortTimestamp(y) - pci.newsSortTimestamp(x));
    assert.deepEqual(sorted.map((x) => x.id), ['11', '12', '10']);
  });
});
