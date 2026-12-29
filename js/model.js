/*
 * Modelo de dados: empresas, metas e registros.
 * Sem dependência de DOM: usado pelo aplicativo (globalThis.HorasModel) e pelos testes (module.exports).
 *
 * Formato (schema 2):
 * {
 *   schema: 2,
 *   empresaAtiva: 'id',
 *   empresas: [{
 *     id, nome,
 *     metaMensal, jornadaDiaria, almocoPadrao,   // minutos
 *     entradaPadrao,                             // horário, em minutos desde 00:00
 *     almocoAutomatico,                          // desconta o almoço quando ele não foi registrado
 *     feriadosNacionais, pontosFacultativos,     // feriados automáticos (booleanos)
 *     metas: { 'AAAA-MM': minutos },             // meta específica de um mês (ex.: mês de entrada ou saída)
 *     dias: { 'AAAA-MM-DD': { entrada, saidaAlmoco, retornoAlmoco, saida, tipo, obs,
 *                             extras: [{ inicio, fim }] } }   // fora da jornada: folga ou após a meia-noite
 *   Dia com mais de duas entradas e saídas troca os quatro horários por
 *   { periodos: [{ inicio, fim }], emPausa }.
 *   }]
 * }
 */
(function (root, factory) {
  const calc = typeof module === 'object' && module.exports ? require('./calc.js') : root.Horas;
  const api = factory(calc);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HorasModel = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (H) {
  'use strict';

  const SCHEMA = 2;
  const FIELDS = ['entrada', 'saidaAlmoco', 'retornoAlmoco', 'saida'];
  const SETTINGS_KEYS = ['metaMensal', 'jornadaDiaria', 'almocoPadrao', 'entradaPadrao'];
  const ACEITA_ZERO = ['almocoPadrao', 'entradaPadrao'];
  const MAX_NOME = 60;
  const MAX_OBS = 200;
  const MAX_PERIODOS = 20; // lançamentos de cada tipo (normal e extra) por dia

  function novoId() {
    return 'e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function limparNome(nome) {
    return typeof nome === 'string' ? nome.trim().slice(0, MAX_NOME) : '';
  }

  /** Mantém só períodos com algum horário válido. Retorna [] se não houver nenhum. */
  function limparPeriodos(src) {
    const lista = [];
    for (const item of Array.isArray(src) ? src : []) {
      if (!item || typeof item !== 'object') continue;
      const clean = {};
      for (const f of ['inicio', 'fim']) if (H.parseTime(item[f]) !== null) clean[f] = item[f];
      if (Object.keys(clean).length && lista.length < MAX_PERIODOS) lista.push(clean);
    }
    return lista;
  }

  /** Lançamentos de um dia, qualquer que seja o formato gravado: { normais, extras, emPausa }. */
  function lancamentosDe(rec) {
    const r = rec || {};
    const extras = limparPeriodos(r.extras);
    const periodos = limparPeriodos(r.periodos);
    if (periodos.length) return { normais: periodos, extras, emPausa: r.emPausa === true };
    const comAlmoco = r.saidaAlmoco || r.retornoAlmoco;
    const normais = comAlmoco
      ? [{ inicio: r.entrada, fim: r.saidaAlmoco }, { inicio: r.retornoAlmoco, fim: r.saida }]
      : [{ inicio: r.entrada, fim: r.saida }];
    return { normais: limparPeriodos(normais), extras, emPausa: !!r.saidaAlmoco && !r.retornoAlmoco && !r.saida };
  }

  /**
   * Novo registro do dia com os lançamentos informados; tipo e observação são mantidos.
   * Até duas entradas e saídas cabem nos quatro campos simples da tabela; acima disso usa `periodos`.
   */
  function aplicarLancamentos(rec, { normais, extras, emPausa }) {
    const novo = { ...(rec || {}) };
    for (const k of [...FIELDS, 'periodos', 'emPausa', 'extras']) delete novo[k];
    const n = limparPeriodos(normais).sort((a, b) => (a.inicio || a.fim).localeCompare(b.inicio || b.fim));
    const pausa = emPausa === true && n.length > 0 && !!n[n.length - 1].fim;
    const por = (campo, valor) => { if (valor) novo[campo] = valor; };
    if (n.length === 1) {
      por('entrada', n[0].inicio);
      por(pausa ? 'saidaAlmoco' : 'saida', n[0].fim);
    } else if (n.length === 2 && !pausa) {
      por('entrada', n[0].inicio);
      por('saidaAlmoco', n[0].fim);
      por('retornoAlmoco', n[1].inicio);
      por('saida', n[1].fim);
    } else if (n.length) {
      novo.periodos = n;
      if (pausa) novo.emPausa = true;
    }
    const ex = limparPeriodos(extras);
    if (ex.length) novo.extras = ex;
    return novo;
  }

  /**
   * Lançamentos editáveis de um dia, em uma lista só. Em folga e abono, só contam os de `extras`;
   * os horários da jornada que já existirem ficam guardados, sem somar.
   */
  function listarLancamentos(rec) {
    const { normais, extras } = lancamentosDe(rec);
    const lista = rec && rec.tipo ? extras : [...normais, ...extras];
    return lista.sort((a, b) => (a.inicio || a.fim).localeCompare(b.inicio || b.fim));
  }

  /** Inverso de listarLancamentos: separa a lista no formato gravado, conforme o tipo do dia. */
  function separarLancamentos(rec, lista) {
    if (rec && rec.tipo) return { normais: lancamentosDe(rec).normais, extras: lista };
    const viraODia = (p) => !!p.inicio && !!p.fim && p.fim < p.inicio;
    return { normais: lista.filter((p) => !viraODia(p)), extras: lista.filter(viraODia) };
  }

  function limparDias(src) {
    const dias = {};
    for (const [iso, rec] of Object.entries(src && typeof src === 'object' ? src : {})) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || !rec || typeof rec !== 'object') continue;
      const clean = {};
      const periodos = limparPeriodos(rec.periodos);
      if (periodos.length) {
        clean.periodos = periodos;
        if (rec.emPausa === true) clean.emPausa = true;
      } else {
        for (const f of FIELDS) if (H.parseTime(rec[f]) !== null) clean[f] = rec[f];
      }
      if (rec.tipo === H.TIPOS.FOLGA || rec.tipo === H.TIPOS.ABONO) clean.tipo = rec.tipo;
      if (typeof rec.obs === 'string' && rec.obs.trim()) clean.obs = rec.obs.trim().slice(0, MAX_OBS);
      const extras = limparPeriodos(rec.extras);
      if (extras.length) clean.extras = extras;
      if (Object.keys(clean).length) dias[iso] = clean;
    }
    return dias;
  }

  function limparMetas(src) {
    const metas = {};
    for (const [mes, min] of Object.entries(src && typeof src === 'object' ? src : {})) {
      if (/^\d{4}-\d{2}$/.test(mes) && Number.isFinite(min) && min >= 0) metas[mes] = Math.round(min);
    }
    return metas;
  }

  /** Cria uma empresa. `dados` pode trazer nome, metaMensal, jornadaDiaria, almocoPadrao, metas e dias. */
  function novaEmpresa(dados) {
    const d = dados || {};
    const empresa = {
      id: typeof d.id === 'string' && /^[\w-]{1,40}$/.test(d.id) ? d.id : novoId(),
      nome: limparNome(d.nome) || 'Empresa',
      feriadosNacionais: d.feriadosNacionais !== false,
      pontosFacultativos: d.pontosFacultativos === true,
      almocoAutomatico: d.almocoAutomatico !== false,
      metas: limparMetas(d.metas),
      dias: limparDias(d.dias),
    };
    for (const key of SETTINGS_KEYS) {
      const v = d[key];
      const valido = Number.isFinite(v) && v >= 0 && (ACEITA_ZERO.includes(key) || v > 0) && (key !== 'entradaPadrao' || v < 24 * 60);
      empresa[key] = valido ? Math.round(v) : H.DEFAULT_SETTINGS[key];
    }
    return empresa;
  }

  /**
   * Converte qualquer entrada (vazia, schema 1 de empresa única ou schema 2) em um estado válido.
   * Nunca lança erro: dados inválidos são descartados.
   */
  function normalizar(data) {
    const estado = { schema: SCHEMA, empresaAtiva: null, empresas: [] };
    if (!data || typeof data !== 'object') return estado;

    if (Array.isArray(data.empresas)) {
      const ids = new Set();
      for (const item of data.empresas) {
        if (!item || typeof item !== 'object') continue;
        const empresa = novaEmpresa(item);
        if (ids.has(empresa.id)) empresa.id = novoId();
        ids.add(empresa.id);
        estado.empresas.push(empresa);
      }
    } else if (data.days || data.settings) {
      // schema 1: uma única configuração e um único mapa de dias
      const temDados = Object.keys(limparDias(data.days)).length > 0;
      if (temDados || data.settings) {
        estado.empresas.push(novaEmpresa({ ...(data.settings || {}), nome: 'Minha empresa', dias: data.days }));
      }
    }

    const ativa = estado.empresas.find((e) => e.id === data.empresaAtiva);
    estado.empresaAtiva = ativa ? ativa.id : estado.empresas.length ? estado.empresas[0].id : null;
    return estado;
  }

  function empresaAtiva(estado) {
    return estado.empresas.find((e) => e.id === estado.empresaAtiva) || null;
  }

  function chaveMes(year, month) {
    return year + '-' + String(month).padStart(2, '0');
  }

  /** Configurações efetivas de um mês: a meta específica do mês, se houver, substitui a meta padrão. */
  function configDoMes(empresa, year, month) {
    const especifica = empresa.metas[chaveMes(year, month)];
    return {
      metaMensal: especifica !== undefined ? especifica : empresa.metaMensal,
      jornadaDiaria: empresa.jornadaDiaria,
      almocoPadrao: empresa.almocoPadrao,
      entradaPadrao: empresa.entradaPadrao,
      almocoAutomatico: empresa.almocoAutomatico,
      feriados: empresa.feriadosNacionais ? H.feriados(year, empresa.pontosFacultativos) : {},
    };
  }

  const SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
  const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

  /**
   * Resumo das horas extras do mês em texto simples, para enviar a quem aprova.
   * Só entram dias encerrados e sem erro; `pendentes` conta os que ficaram de fora e merecem revisão.
   */
  function resumoExtras(empresa, year, month, todayISO) {
    const sum = H.summarizeMonth(year, month, empresa.dias, configDoMes(empresa, year, month), todayISO);
    const comErro = (p) => p.errors.length > 0 || p.extraErrors.length > 0;
    const dias = sum.perDay.filter((p) => p.extra > 0 && p.complete && !comErro(p));
    const pendentes = sum.perDay.filter((p) => comErro(p) || (p.extra > 0 && !p.complete)).length;
    const total = dias.reduce((acc, p) => acc + p.extra, 0);
    const doisDigitos = (n) => String(n).padStart(2, '0');

    const linhas = dias.map((p) => {
      const rec = empresa.dias[p.iso];
      const motivo = p.feriado ? ', feriado' : p.tipo === H.TIPOS.FOLGA ? ', folga' : '';
      const horarios = listarLancamentos(rec).map((l) => l.inicio + ' às ' + l.fim).join(', ');
      return doisDigitos(p.day) + '/' + doisDigitos(month) + ' (' + SEMANA[H.weekday(year, month, p.day)] + motivo + '): ' + horarios +
        (p.lunchAuto ? ', com ' + H.formatDuration(empresa.almocoPadrao) + ' de almoço' : '') +
        ' = ' + H.formatDuration(p.extra) + ' extras' + (rec.obs ? ' (' + rec.obs + ')' : '');
    });
    const texto = [
      'Horas extras de ' + MESES[month - 1] + ' de ' + year,
      'Empresa: ' + empresa.nome,
      '',
      ...(linhas.length ? linhas : ['Nenhuma hora extra no mês.']),
      ...(linhas.length ? ['', 'Total: ' + H.formatDuration(total) + ' de horas extras em ' + dias.length + (dias.length === 1 ? ' dia' : ' dias')] : []),
    ].join('\n');
    return { texto, dias: dias.length, total, pendentes };
  }

  return { SCHEMA, FIELDS, MAX_NOME, MAX_OBS, MAX_PERIODOS, lancamentosDe, listarLancamentos, separarLancamentos, aplicarLancamentos, novaEmpresa, normalizar, empresaAtiva, chaveMes, configDoMes, resumoExtras };
});
