'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../js/model.js');
const H = require('../js/calc.js');

test('entrada vazia ou inválida gera estado sem empresas', () => {
  for (const data of [null, undefined, 'x', 42, {}, { empresas: 'x' }]) {
    const estado = M.normalizar(data);
    assert.deepEqual(estado, { schema: 2, empresaAtiva: null, empresas: [] });
  }
});

test('migra o formato antigo de empresa única', () => {
  const estado = M.normalizar({
    settings: { metaMensal: 9000, jornadaDiaria: 450, almocoPadrao: 30 },
    days: { '2026-11-02': { entrada: '08:00', saida: '17:00', obs: ' ok ' }, lixo: { entrada: '08:00' } },
  });
  assert.equal(estado.empresas.length, 1);
  const e = estado.empresas[0];
  assert.equal(estado.empresaAtiva, e.id);
  assert.deepEqual([e.nome, e.metaMensal, e.jornadaDiaria, e.almocoPadrao], ['Minha empresa', 9000, 450, 30]);
  assert.deepEqual(e.dias, { '2026-11-02': { entrada: '08:00', saida: '17:00', obs: 'ok' } });
});

test('nova empresa usa padrões e descarta valores inválidos', () => {
  const e = M.novaEmpresa({ nome: '  Acme  ', metaMensal: -5, jornadaDiaria: 0, almocoPadrao: 0 });
  assert.deepEqual([e.nome, e.metaMensal, e.jornadaDiaria, e.almocoPadrao], ['Acme', 9120, 480, 0]);
  assert.equal(M.novaEmpresa({}).nome, 'Empresa');
  assert.notEqual(M.novaEmpresa({}).id, M.novaEmpresa({}).id);
});

test('normaliza várias empresas, ids duplicados e empresa ativa inexistente', () => {
  const estado = M.normalizar({
    empresaAtiva: 'nao-existe',
    empresas: [
      { id: 'a', nome: 'Antiga', metaMensal: 9120, dias: { '2026-10-01': { entrada: '25:00', saida: '17:00' } } },
      { id: 'a', nome: 'Nova', metaMensal: 9600, metas: { '2026-11': 4800, ruim: 1, '2026-12': -1 } },
      null,
    ],
  });
  assert.equal(estado.empresas.length, 2);
  assert.notEqual(estado.empresas[0].id, estado.empresas[1].id);
  assert.equal(estado.empresaAtiva, 'a');
  assert.deepEqual(estado.empresas[0].dias, { '2026-10-01': { saida: '17:00' } });
  assert.deepEqual(estado.empresas[1].metas, { '2026-11': 4800 });
});

test('preserva a empresa ativa válida e é idempotente', () => {
  const base = M.normalizar({ empresaAtiva: 'b', empresas: [{ id: 'a', nome: 'A' }, { id: 'b', nome: 'B' }] });
  assert.equal(M.empresaAtiva(base).nome, 'B');
  assert.deepEqual(M.normalizar(JSON.parse(JSON.stringify(base))), base);
});

test('meta específica do mês substitui a meta padrão', () => {
  const e = M.novaEmpresa({ nome: 'A', metaMensal: 9120, metas: { '2026-11': 4800 } });
  assert.equal(M.configDoMes(e, 2026, 11).metaMensal, 4800);
  assert.equal(M.configDoMes(e, 2026, 12).metaMensal, 9120);
  assert.equal(M.configDoMes(e, 2026, 11).jornadaDiaria, 480);
});

test('feriados automáticos por empresa', () => {
  const padrao = M.novaEmpresa({ nome: 'A' });
  assert.deepEqual([padrao.feriadosNacionais, padrao.pontosFacultativos], [true, false]);
  assert.equal(M.configDoMes(padrao, 2026, 11).feriados['2026-11-02'], 'Finados');
  assert.equal(M.configDoMes(padrao, 2026, 2).feriados['2026-02-17'], undefined);
  const facultativos = M.novaEmpresa({ nome: 'B', pontosFacultativos: true });
  assert.equal(M.configDoMes(facultativos, 2026, 2).feriados['2026-02-17'], 'Carnaval');
  const semFeriados = M.novaEmpresa({ nome: 'C', feriadosNacionais: false, pontosFacultativos: true });
  assert.deepEqual(M.configDoMes(semFeriados, 2026, 11).feriados, {});
});

test('horas extras: mantém períodos válidos e descarta o resto', () => {
  const muitos = Array.from({ length: 25 }, () => ({ inicio: '18:00', fim: '19:00' }));
  const e = M.novaEmpresa({ dias: {
    '2026-11-02': { extras: [{ inicio: '18:00', fim: '19:00', x: 1 }, { inicio: '25:00' }, {}, null, { inicio: '20:00' }] },
    '2026-11-03': { extras: 'x' },
    '2026-11-04': { extras: muitos },
  } });
  assert.deepEqual(e.dias['2026-11-02'], { extras: [{ inicio: '18:00', fim: '19:00' }, { inicio: '20:00' }] });
  assert.equal(e.dias['2026-11-03'], undefined);
  assert.equal(e.dias['2026-11-04'].extras.length, M.MAX_PERIODOS);
});

test('lançamentos: até dois cabem nos campos simples, acima disso viram períodos', () => {
  const p = (inicio, fim) => ({ inicio, fim });
  const aplicar = (normais, emPausa = false, rec = { obs: 'x' }) => M.aplicarLancamentos(rec, { normais, extras: [], emPausa });
  assert.deepEqual(aplicar([]), { obs: 'x' });
  assert.deepEqual(aplicar([p('08:00', '12:00')]), { obs: 'x', entrada: '08:00', saida: '12:00' });
  assert.deepEqual(aplicar([p('08:00', '12:00')], true), { obs: 'x', entrada: '08:00', saidaAlmoco: '12:00' });
  assert.deepEqual(aplicar([p('13:00', '17:00'), p('08:00', '12:00')]),
    { obs: 'x', entrada: '08:00', saidaAlmoco: '12:00', retornoAlmoco: '13:00', saida: '17:00' });
  const tres = [p('08:00', '10:00'), p('10:30', '12:00'), p('13:00', '17:00')];
  assert.deepEqual(aplicar(tres), { obs: 'x', periodos: tres });
  assert.equal(aplicar(tres.slice(0, 2), true).emPausa, true);
  // voltar de vários para dois limpa o formato de períodos
  assert.deepEqual(Object.keys(aplicar(tres.slice(0, 2), false, { periodos: tres, emPausa: true })).sort(),
    ['entrada', 'retornoAlmoco', 'saida', 'saidaAlmoco']);
});

test('lançamentos: ler e gravar de novo não altera o registro', () => {
  const casos = [
    { entrada: '08:00' }, { entrada: '08:00', saida: '12:00' }, { entrada: '08:00', saidaAlmoco: '12:00' },
    { entrada: '08:00', saidaAlmoco: '12:00', retornoAlmoco: '13:00' },
    { entrada: '08:00', saidaAlmoco: '12:00', retornoAlmoco: '13:00', saida: '17:00', tipo: 'abono', extras: [{ inicio: '18:00', fim: '19:00' }] },
    { periodos: [{ inicio: '08:00', fim: '09:00' }, { inicio: '10:00', fim: '11:00' }], emPausa: true },
  ];
  for (const rec of casos) {
    assert.deepEqual(M.aplicarLancamentos(rec, M.lancamentosDe(rec)), rec);
    assert.deepEqual(M.novaEmpresa({ dias: { '2026-11-03': rec } }).dias['2026-11-03'], rec);
  }
});

test('horário padrão e almoço automático: valores iniciais e inválidos', () => {
  const e = M.novaEmpresa({});
  assert.deepEqual([e.entradaPadrao, e.almocoAutomatico], [540, true]);
  const f = M.novaEmpresa({ entradaPadrao: 1440, almocoAutomatico: false });
  assert.deepEqual([f.entradaPadrao, f.almocoAutomatico], [540, false]);
  assert.equal(M.configDoMes(M.novaEmpresa({ entradaPadrao: 0 }), 2026, 12).entradaPadrao, 0);
});

test('lista única de lançamentos: separa o que vira o dia e preserva a jornada em folga', () => {
  const p = (inicio, fim) => ({ inicio, fim });
  const antigo = { entrada: '09:00', saidaAlmoco: '12:00', retornoAlmoco: '13:00', saida: '18:00', extras: [p('19:00', '20:00'), p('22:00', '01:00')] };
  const lista = M.listarLancamentos(antigo);
  assert.deepEqual(lista, [p('09:00', '12:00'), p('13:00', '18:00'), p('19:00', '20:00'), p('22:00', '01:00')]);
  const novo = M.aplicarLancamentos(antigo, M.separarLancamentos(antigo, lista));
  assert.deepEqual(novo, { periodos: lista.slice(0, 3), extras: [p('22:00', '01:00')] });
  assert.equal(H.evaluateDay(novo, H.DEFAULT_SETTINGS).minutes, H.evaluateDay(antigo, H.DEFAULT_SETTINGS).minutes);

  const folga = { tipo: 'folga', entrada: '09:00', saida: '12:00' };
  assert.deepEqual(M.listarLancamentos(folga), []);
  assert.deepEqual(M.aplicarLancamentos(folga, M.separarLancamentos(folga, [p('14:00', '16:00')])), { ...folga, extras: [p('14:00', '16:00')] });
});

test('resumo de extras: lista só os dias com hora extra, com horários e total', () => {
  const e = M.novaEmpresa({ nome: 'Acme', dias: {
    '2026-12-14': { entrada: '09:00', saida: '18:00' }, // 8h: não entra
    '2026-12-15': { entrada: '09:00', saidaAlmoco: '12:00', retornoAlmoco: '13:00', saida: '19:30', obs: 'Implantação' },
    '2026-12-17': { entrada: '09:00', saida: '20:00' },
    '2026-12-19': { entrada: '09:00', saida: '12:00' },
    '2026-12-22': { tipo: 'folga', extras: [{ inicio: '10:00', fim: '12:00' }] },
    '2026-12-23': { entrada: '18:00', saida: '09:00' }, // com erro
    '2026-12-25': { entrada: '09:00', saida: '13:00' },
  } });
  const r = M.resumoExtras(e, 2026, 12, '2026-12-29');
  assert.equal(r.texto, [
    'Horas extras de dezembro de 2026',
    'Empresa: Acme',
    '',
    '15/12 (ter): 09:00 às 12:00, 13:00 às 19:30 = 01:30 extras (Implantação)',
    '17/12 (qui): 09:00 às 20:00, com 01:00 de almoço = 02:00 extras',
    '19/12 (sáb): 09:00 às 12:00 = 03:00 extras',
    '22/12 (ter, folga): 10:00 às 12:00 = 02:00 extras',
    '25/12 (sex, feriado): 09:00 às 13:00 = 04:00 extras',
    '',
    'Total: 12:30 de horas extras em 5 dias',
  ].join('\n'));
  assert.deepEqual([r.dias, r.total, r.pendentes], [5, 750, 1]);
  assert.match(M.resumoExtras(e, 2026, 11, '2026-12-29').texto, /Nenhuma hora extra no mês\.$/);
});
