'use strict';
/*
 * Preferências de atualização e leitura das releases do GitHub.
 * Sem dependência do Electron, para poder ser testado. As preferências ficam em preferencias.json,
 * fora do cofre, porque são necessárias antes de a senha ser digitada; não contêm dados pessoais.
 */
const REPO = 'Allysonubius/horas';
const API_RELEASES = 'https://api.github.com/repos/' + REPO + '/releases?per_page=20';
const INTERVALO_MS = 4 * 60 * 60 * 1000;

const VERIFICAR = ['abrir', 'periodico', 'manual'];
const PADRAO = Object.freeze({ verificar: 'abrir', automatico: true });

function normalizar(p) {
  const src = p && typeof p === 'object' ? p : {};
  return {
    verificar: VERIFICAR.includes(src.verificar) ? src.verificar : PADRAO.verificar,
    automatico: typeof src.automatico === 'boolean' ? src.automatico : PADRAO.automatico,
  };
}

const TAG = /^v\d+\.\d+\.\d+$/;

/** Converte a resposta da API do GitHub, descartando rascunhos, prévias e tags fora do padrão. */
function listarReleases(json) {
  return (Array.isArray(json) ? json : [])
    .filter((r) => r && !r.draft && !r.prerelease && TAG.test(r.tag_name))
    .map((r) => ({
      tag: r.tag_name,
      versao: r.tag_name.slice(1),
      data: typeof r.published_at === 'string' ? r.published_at : null,
      notas: typeof r.body === 'string' ? r.body : '',
    }));
}

function urlRelease(tag) {
  if (!TAG.test(tag)) throw new Error('Versão inválida.');
  return 'https://github.com/' + REPO + '/releases/tag/' + tag;
}

module.exports = { API_RELEASES, INTERVALO_MS, PADRAO, normalizar, listarReleases, urlRelease };
