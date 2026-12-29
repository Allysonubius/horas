'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../electron/atualizacoes.js');

test('preferências inválidas voltam ao padrão', () => {
  for (const p of [null, 'x', {}, { verificar: 'nunca', automatico: 'sim' }]) assert.deepEqual(A.normalizar(p), A.PADRAO);
  assert.deepEqual(A.normalizar({ verificar: 'manual', automatico: false, outro: 1 }), { verificar: 'manual', automatico: false });
});

test('releases: ignora rascunho, prévia e tag fora do padrão', () => {
  const lista = A.listarReleases([
    { tag_name: 'v2.5.0', published_at: '2026-12-29T00:00:00Z', body: 'notas' },
    { tag_name: 'v2.6.0', draft: true }, { tag_name: 'v2.6.0', prerelease: true }, { tag_name: 'teste' }, null,
  ]);
  assert.deepEqual(lista, [{ tag: 'v2.5.0', versao: '2.5.0', data: '2026-12-29T00:00:00Z', notas: 'notas' }]);
  assert.deepEqual(A.listarReleases({ message: 'rate limit' }), []);
});

test('link da release só aceita tag de versão', () => {
  assert.equal(A.urlRelease('v2.5.0'), 'https://github.com/Allysonubius/horas/releases/tag/v2.5.0');
  assert.throws(() => A.urlRelease('../../outro'));
  assert.throws(() => A.urlRelease(undefined));
});
