'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('../js/calc.js');
const pkg = require('../package.json');

const S = H.DEFAULT_SETTINGS;
const full = (entrada, saidaAlmoco, retornoAlmoco, saida) => ({ entrada, saidaAlmoco, retornoAlmoco, saida });

test('versão do app acompanha o package.json', () => {
  assert.equal(H.VERSION, pkg.version);
});

test('parse e formatação', () => {
  assert.equal(H.parseTime('08:30'), 510);
  assert.equal(H.parseTime('24:00'), null);
  assert.equal(H.parseTime(''), null);
  assert.equal(H.parseDuration('152:00'), 9120);
  assert.equal(H.parseDuration('8'), 480);
  assert.equal(H.parseDuration('1:75'), null);
  assert.equal(H.formatDuration(9120), '152:00');
  assert.equal(H.formatDuration(-45, true), '-00:45');
  assert.equal(H.formatDuration(30, true), '+00:30');
  assert.equal(H.formatDuration(0, true), '00:00');
  assert.equal(H.formatClock(1025), '17:05');
  assert.equal(H.formatClock(1500), null);
});

test('dia completo com almoço soma 8h', () => {
  const ev = H.evaluateDay(full('08:00', '12:00', '13:00', '17:00'), S);
  assert.deepEqual([ev.minutes, ev.complete, ev.errors.length], [480, true, 0]);
});

test('dia sem almoço é aceito', () => {
  const ev = H.evaluateDay({ entrada: '08:00', saida: '14:00' }, S);
  assert.deepEqual([ev.minutes, ev.complete], [360, true]);
});

test('dia em andamento conta só a manhã encerrada', () => {
  assert.equal(H.evaluateDay({ entrada: '08:00' }, S).minutes, 0);
  const ev = H.evaluateDay({ entrada: '08:00', saidaAlmoco: '12:00' }, S);
  assert.deepEqual([ev.minutes, ev.complete, ev.errors.length], [240, false, 0]);
});

test('validações de ordem e preenchimento', () => {
  assert.ok(H.evaluateDay(full('08:00', '07:00', '13:00', '17:00'), S).errors.length);
  assert.ok(H.evaluateDay(full('08:00', '12:00', '11:00', '17:00'), S).errors.length);
  assert.ok(H.evaluateDay(full('08:00', '12:00', '13:00', '12:30'), S).errors.length);
  assert.ok(H.evaluateDay({ entrada: '08:00', saidaAlmoco: '12:00', saida: '17:00' }, S).errors.length);
  assert.ok(H.evaluateDay({ saida: '17:00' }, S).errors.length);
  assert.ok(H.evaluateDay({ entrada: '08:00', retornoAlmoco: '13:00' }, S).errors.length);
});

test('abono credita a jornada e folga não conta', () => {
  assert.equal(H.evaluateDay({ tipo: 'abono' }, S).minutes, 480);
  assert.equal(H.evaluateDay({ tipo: 'folga', entrada: '08:00', saida: '17:00' }, S).minutes, 0);
});

test('saída prevista para a jornada', () => {
  // sem almoço registrado: assume o almoço padrão de 1h
  assert.equal(H.exitTimeFor({ entrada: '08:00' }, 480, S), 17 * 60);
  // almoço de 1h30 registrado
  assert.equal(H.exitTimeFor({ entrada: '08:00', saidaAlmoco: '12:00', retornoAlmoco: '13:30' }, 480, S), 17 * 60 + 30);
  // saiu para o almoço e ainda não voltou
  assert.equal(H.exitTimeFor({ entrada: '09:00', saidaAlmoco: '12:00' }, 480, S), 18 * 60);
  assert.equal(H.exitTimeFor({}, 480, S), null);
});

test('sugestão de saída compensa o saldo acumulado', () => {
  const rec = { entrada: '08:00', saidaAlmoco: '12:00', retornoAlmoco: '13:00' };
  assert.equal(H.exitSuggestions(rec, 90, S).compensated, 15 * 60 + 30); // +1h30 -> sai mais cedo
  assert.equal(H.exitSuggestions(rec, -45, S).compensated, 17 * 60 + 45); // -0h45 -> sai mais tarde
  assert.equal(H.exitSuggestions(rec, 0, S).normal, 17 * 60);
  // saldo maior que a jornada: não sugere saída antes do retorno do almoço
  assert.equal(H.exitSuggestions(rec, 600, S).compensated, 13 * 60);
});

test('resumo do mês: novembro/2026 com 19 dias de 8h fecha 152h', () => {
  const days = {};
  let count = 0;
  for (let d = 1; d <= 30 && count < 19; d++) {
    if (H.isWeekend(2026, 11, d)) continue;
    days[H.isoDate(2026, 11, d)] = full('08:00', '12:00', '13:00', '17:00');
    count++;
  }
  const sum = H.summarizeMonth(2026, 11, days, S, '2026-11-30');
  assert.equal(sum.worked, 152 * 60);
  assert.equal(sum.missing, 0);
  assert.equal(sum.balance, 0);
  assert.equal(sum.daysDone, 19);
});

test('resumo do mês: saldo, dias restantes e média necessária', () => {
  const days = {
    '2026-11-02': full('08:00', '12:00', '13:00', '18:00'), // 9h -> +1h
    '2026-11-03': full('08:00', '12:00', '13:00', '16:30'), // 7h30 -> -0h30
    '2026-11-04': { tipo: 'folga' },
    '2026-11-07': { entrada: '08:00', saida: '10:00' }, // sábado: 2h extras
  };
  const sum = H.summarizeMonth(2026, 11, days, S, '2026-11-05');
  assert.equal(sum.worked, 540 + 450 + 120);
  assert.equal(sum.balance, 60 - 30 + 120);
  // novembro/2026 tem 21 dias úteis; 2 concluídos e 1 folga
  assert.equal(sum.remainingWorkdays, 18);
  assert.equal(sum.missing, 152 * 60 - 1110);
  assert.equal(sum.requiredPerDay, Math.ceil((152 * 60 - 1110) / 18));
  assert.equal(sum.projected, 1110 + 18 * 480);
});

test('dias úteis passados sem registro não entram como restantes', () => {
  const sum = H.summarizeMonth(2026, 11, {}, S, '2026-11-16');
  assert.equal(sum.remainingWorkdays, 11); // 16 a 30 de novembro
});

test('dia em andamento não é contado em dobro na projeção', () => {
  const days = { '2026-11-30': { entrada: '08:00', saidaAlmoco: '12:00' } };
  const sum = H.summarizeMonth(2026, 11, days, S, '2026-11-30');
  assert.equal(sum.worked, 240);
  assert.equal(sum.remainingWorkdays, 1);
  assert.equal(sum.projected, 480);
});

test('almoço registrado é medido e não conta como trabalho', () => {
  const ev = H.evaluateDay(full('08:00', '12:00', '13:30', '17:30'), S);
  assert.deepEqual([ev.minutes, ev.lunch], [480, 90]);
  assert.equal(H.evaluateDay({ entrada: '08:00', saida: '14:00' }, S).lunch, 0);
  // almoço já encerrado em um dia ainda em andamento
  assert.equal(H.evaluateDay({ entrada: '08:00', saidaAlmoco: '12:00', retornoAlmoco: '12:45' }, S).lunch, 45);
  const sum = H.summarizeMonth(2026, 11, {
    '2026-11-02': full('08:00', '12:00', '13:00', '17:00'),
    '2026-11-03': full('08:00', '12:00', '12:30', '16:30'),
  }, S, '2026-11-04');
  assert.equal(sum.lunchTotal, 90);
});

test('Páscoa e feriados nacionais', () => {
  assert.deepEqual(H.pascoa(2026), { month: 4, day: 5 });
  assert.deepEqual(H.pascoa(2027), { month: 3, day: 28 });
  assert.deepEqual(H.pascoa(2038), { month: 4, day: 25 });
  const f = H.feriados(2026, false);
  assert.equal(f['2026-04-03'], 'Sexta-feira Santa');
  assert.equal(f['2026-11-20'], 'Dia da Consciência Negra');
  assert.equal(f['2026-12-25'], 'Natal');
  assert.equal(Object.keys(f).length, 10);
  assert.equal(f['2026-02-17'], undefined);
  const fac = H.feriados(2026, true);
  assert.equal(fac['2026-02-16'], 'Carnaval');
  assert.equal(fac['2026-02-17'], 'Carnaval');
  assert.equal(fac['2026-06-04'], 'Corpus Christi');
  assert.equal(H.feriados(2023, false)['2023-11-20'], undefined);
});

test('feriado em dia útil não conta como dia de trabalho', () => {
  const comFeriados = { ...S, feriados: H.feriados(2026, false) };
  // novembro/2026: 21 dias de segunda a sexta, menos Finados (seg, 02) e Consciência Negra (sex, 20)
  const vazio = H.summarizeMonth(2026, 11, {}, comFeriados, '2026-11-01');
  assert.equal(vazio.remainingWorkdays, 19);
  assert.equal(vazio.projected, 152 * 60);
  assert.equal(vazio.perDay[1].feriado, 'Finados');
  assert.equal(H.summarizeMonth(2026, 11, {}, S, '2026-11-01').remainingWorkdays, 21);
  // trabalhar no feriado gera saldo integral, como em fim de semana
  const sum = H.summarizeMonth(2026, 11, { '2026-11-02': full('08:00', '12:00', '13:00', '15:00') }, comFeriados, '2026-11-03');
  assert.equal(sum.balance, 360);
  assert.equal(sum.remainingWorkdays, 19); // o feriado nunca entrou na conta de dias úteis
});

test('previsão do dia: só com a entrada estima almoço e saída', () => {
  const p = H.dayForecast({ entrada: '08:15' }, S);
  assert.deepEqual([p.saidaAlmoco, p.retornoAlmoco, p.saida], [12 * 60 + 15, 13 * 60 + 15, 17 * 60 + 15]);
  assert.deepEqual(p.previsto, { saidaAlmoco: true, retornoAlmoco: true, saida: true });
  assert.deepEqual([p.total, p.almoco], [480, 60]);
  assert.equal(H.dayForecast({}, S), null);
  // a saída prevista coincide com a sugestão já usada no painel "Hoje"
  assert.equal(p.saida, H.exitTimeFor({ entrada: '08:15' }, 480, S));
});

test('previsão do dia: usa o que já foi digitado', () => {
  const almocando = H.dayForecast({ entrada: '08:00', saidaAlmoco: '11:30' }, S);
  assert.deepEqual([almocando.retornoAlmoco, almocando.saida, almocando.total], [12 * 60 + 30, 17 * 60, 480]);
  assert.deepEqual(almocando.previsto, { saidaAlmoco: false, retornoAlmoco: true, saida: true });
  const voltou = H.dayForecast({ entrada: '08:00', saidaAlmoco: '12:00', retornoAlmoco: '13:30' }, S);
  assert.deepEqual([voltou.saida, voltou.almoco, voltou.total], [17 * 60 + 30, 90, 480]);
  assert.deepEqual(voltou.previsto, { saidaAlmoco: false, retornoAlmoco: false, saida: true });
  const fechado = H.dayForecast(full('08:00', '12:00', '13:00', '18:00'), S);
  assert.deepEqual([fechado.total, fechado.previsto.saida], [540, false]);
  // sem almoço padrão, não estima almoço
  const direto = H.dayForecast({ entrada: '08:00' }, { ...S, jornadaDiaria: 360, almocoPadrao: 0 });
  assert.deepEqual([direto.saidaAlmoco, direto.saida, direto.total], [null, 14 * 60, 360]);
});

test('previsão do dia: horas trabalhadas até agora', () => {
  assert.equal(H.dayForecast({ entrada: '08:00' }, S, 10 * 60 + 30).ateAgora, 150);
  assert.equal(H.dayForecast({ entrada: '08:00' }, S, 7 * 60).ateAgora, 0);
  assert.equal(H.dayForecast({ entrada: '08:00', saidaAlmoco: '12:00' }, S, 12 * 60 + 40).ateAgora, 240);
  assert.equal(H.dayForecast({ entrada: '08:00', saidaAlmoco: '12:00', retornoAlmoco: '13:00' }, S, 15 * 60).ateAgora, 360);
  assert.equal(H.dayForecast(full('08:00', '12:00', '13:00', '17:00'), S, 23 * 60).ateAgora, 480);
  assert.equal(H.dayForecast({ entrada: '08:00' }, S).ateAgora, null);
});

const comExtras = (rec, ...periodos) => ({ ...rec, extras: periodos.map(([inicio, fim]) => ({ inicio, fim })) });
const DIA_8H = full('08:00', '12:00', '13:00', '17:00');

test('horas extras: vários períodos somam ao total do dia', () => {
  const ev = H.evaluateDay(comExtras(DIA_8H, ['06:30', '07:30'], ['18:00', '19:15']), S);
  assert.deepEqual([ev.regular, ev.extra, ev.minutes, ev.complete], [480, 135, 615, true]);
  // encostar na jornada não é coincidir; almoço trabalhado e virada da meia-noite são aceitos
  assert.equal(H.evaluateDay(comExtras(DIA_8H, ['17:00', '18:00']), S).extra, 60);
  assert.equal(H.evaluateDay(comExtras(DIA_8H, ['12:00', '12:30']), S).extra, 30);
  assert.equal(H.evaluateDay(comExtras(DIA_8H, ['22:00', '01:00']), S).extra, 180);
});

test('horas extras: período inválido não é somado e não invalida o dia', () => {
  const casos = [['16:00', '18:00'], ['18:00', '18:00'], ['19:00', '18:00'], ['', '18:00'], ['07:00', '20:00']];
  for (const c of casos) {
    const ev = H.evaluateDay(comExtras(DIA_8H, c), S);
    assert.deepEqual([ev.extra, ev.minutes, ev.extraErrors.length, ev.errors.length], [0, 480, 1, 0], c.join('-'));
  }
  const dobro = H.evaluateDay(comExtras(DIA_8H, ['18:00', '20:00'], ['19:00', '21:00']), S);
  assert.deepEqual([dobro.extra, dobro.extraErrors.length], [120, 1]);
  const aberto = H.evaluateDay(comExtras(DIA_8H, ['18:00', '']), S);
  assert.deepEqual([aberto.extra, aberto.extraPending, aberto.extraErrors.length], [0, true, 0]);
  // jornada em andamento: a extra não pode passar por cima da entrada
  assert.equal(H.evaluateDay(comExtras({ entrada: '08:00' }, ['07:00', '09:00']), S).extraErrors.length, 1);
  assert.equal(H.evaluateDay(comExtras({ entrada: '08:00' }, ['07:00', '08:00']), S).extra, 60);
});

test('horas extras no mês: saldo, folga, fim de semana e projeção', () => {
  const sum = H.summarizeMonth(2026, 11, {
    '2026-11-02': comExtras(DIA_8H, ['18:00', '19:00']), // +1h
    '2026-11-03': comExtras({ tipo: 'folga' }, ['09:00', '11:00']), // folga: +2h
    '2026-11-07': comExtras({}, ['09:00', '12:00']), // sábado: +3h
    '2026-11-09': comExtras({ entrada: '08:00', saidaAlmoco: '12:00' }, ['06:00', '07:00']), // em andamento: 5h, ainda abaixo da jornada
  }, S, '2026-11-09');
  assert.equal(sum.extraTotal, 6 * 60);
  assert.equal(sum.balance, 6 * 60);
  assert.equal(sum.worked, 480 + 240 + 7 * 60);
  // 16 dias úteis de 09 a 30; as 5h já trabalhadas hoje não contam em dobro
  assert.equal(sum.remainingWorkdays, 16);
  assert.equal(sum.projected, 480 + 6 * 60 + 16 * 480);
});

const varios = (...l) => ({ periodos: l.map(([inicio, fim]) => ({ inicio, fim })) });
const CINCO = [['08:00', '09:30'], ['10:00', '12:00'], ['13:00', '15:00'], ['15:15', '16:45'], ['18:00', '19:00']];

test('várias entradas e saídas: soma os períodos e mede as pausas', () => {
  const ev = H.evaluateDay(varios(...CINCO), S);
  assert.deepEqual([ev.minutes, ev.lunch, ev.complete, ev.errors.length], [480, 180, true, 0]);
  assert.equal(H.evaluateDay(varios(...[...CINCO].reverse()), S).minutes, 480); // a ordem de digitação não importa
  assert.equal(H.evaluateDay(comExtras(varios(...CINCO), ['17:00', '18:00']), S).minutes, 540);
  assert.equal(H.evaluateDay(comExtras(varios(...CINCO), ['14:00', '14:30']), S).extraErrors.length, 1);
});

test('várias entradas e saídas: validações', () => {
  const erros = (...l) => H.evaluateDay(varios(...l), S).errors.length;
  assert.equal(erros(['08:00', ''], ['10:00', '12:00']), 1);
  assert.equal(erros(['08:00', '10:30'], ['10:00', '12:00']), 1);
  assert.equal(erros(['08:00', '07:00']), 1);
  assert.equal(erros(['', '10:00']), 1);
  assert.equal(erros(['08:00', '10:00'], ['10:00', '']), 0);
});

test('várias entradas e saídas: previsão com lançamento aberto e em pausa', () => {
  const aberto = varios(['08:00', '10:00'], ['10:30', '12:00'], ['13:00', '']);
  const f = H.dayForecast(aberto, S, 14 * 60);
  assert.deepEqual([f.saida, f.total, f.almoco, f.ateAgora, f.previsto.saida], [17 * 60 + 30, 480, 90, 270, true]);
  assert.equal(H.exitSuggestions(aberto, 60, S).compensated, 16 * 60 + 30);
  const pausa = { ...varios(['08:00', '10:00'], ['10:30', '12:00']), emPausa: true };
  const ev = H.evaluateDay(pausa, S);
  assert.deepEqual([ev.complete, ev.minutes], [false, 210]);
  const g = H.dayForecast(pausa, S, 13 * 60); // volta agora, 13:00
  assert.deepEqual([g.saida, g.total, g.almoco, g.ateAgora], [17 * 60 + 30, 480, 90, 210]);
  const sum = H.summarizeMonth(2026, 11, { '2026-11-30': pausa }, S, '2026-11-30');
  assert.deepEqual([sum.remainingWorkdays, sum.projected, sum.balance], [1, 480, 0]);
});

test('comparativo do ano: totais, média, melhor mês e diferença entre meses', () => {
  const dias = {
    '2025-12-01': full('08:00', '12:00', '13:00', '17:00'), // 8h
    '2026-01-05': full('08:00', '12:00', '13:00', '18:00'), // 9h
    '2026-02-02': comExtras(DIA_8H, ['18:00', '20:00']), // 8h + 2h extras
    '2026-04-01': DIA_8H, // março sem registros
    '2026-05-04': DIA_8H, // mês atual
    '2026-06-01': { obs: 'férias?' }, // observação não é registro
  };
  const metas = { 2: 600 };
  const ano = H.summarizeYear(2026, dias, (y, m) => ({ ...S, metaMensal: metas[m] || S.metaMensal }), '2026-05-15');
  const mes = (m) => ano.months[m - 1];
  assert.equal(ano.months.length, 12);
  assert.deepEqual([mes(1).worked, mes(1).diff, mes(1).situacao], [540, 60, 'fechado']); // compara com dezembro anterior
  assert.deepEqual([mes(2).regular, mes(2).extra, mes(2).worked, mes(2).goal, mes(2).percent, mes(2).diff], [480, 120, 600, 600, 100, 60]);
  assert.deepEqual([mes(3).registros, mes(4).diff], [false, null]);
  assert.deepEqual([mes(5).situacao, mes(5).diff], ['andamento', null]); // mês incompleto não é comparado
  assert.deepEqual([mes(6).registros, mes(6).situacao], [false, 'futuro']);
  assert.deepEqual([ano.ativos, ano.fechados, ano.metasAtingidas], [4, 3, 1]);
  assert.deepEqual([ano.worked, ano.extra, ano.balance], [540 + 600 + 960, 180, 180]);
  assert.equal(ano.average, (540 + 600 + 480) / 3);
  assert.equal(ano.best.month, 2);
});

test('comparativo do ano: sem registros e só com o mês atual', () => {
  const conf = () => S;
  const vazio = H.summarizeYear(2026, {}, conf, '2026-05-15');
  assert.deepEqual([vazio.ativos, vazio.average, vazio.best, vazio.worked], [0, 0, null, 0]);
  assert.equal(H.summarizeYear(2026, { '2026-05-04': DIA_8H }, conf, '2026-05-15').average, 480);
});

const AUTO = { ...S, almocoAutomatico: true };

test('hora extra automática: tudo o que passa da jornada, sem marcar', () => {
  const sum = H.summarizeMonth(2026, 11, {
    '2026-11-03': full('09:00', '12:00', '13:00', '18:00'), // 8h
    '2026-11-04': full('09:00', '12:00', '13:00', '19:30'), // 9h30
    '2026-11-05': full('09:00', '12:00', '13:00', '17:00'), // 7h
    '2026-11-06': varios(['09:00', '12:00'], ['13:00', '18:00'], ['19:00', '21:00']), // 10h
    '2026-11-07': { entrada: '09:00', saida: '12:00' }, // sábado: tudo é extra
    '2026-11-09': { extras: [{ inicio: '22:00', fim: '07:00' }] }, // noturno: 9h, 1h extra
  }, S, '2026-11-30');
  const extra = (d) => sum.perDay[d - 1].extra;
  assert.deepEqual([3, 4, 5, 6, 7, 9].map(extra), [0, 90, 0, 120, 180, 60]);
  assert.deepEqual([sum.extraTotal, sum.balance, sum.daysDone], [450, 450 - 60, 6]);
});

test('almoço automático: desconta só quando não foi registrado', () => {
  const ver = (rec, s = AUTO) => { const ev = H.evaluateDay(rec, s); return [ev.minutes, ev.lunch, !!ev.lunchAuto]; };
  assert.deepEqual(ver({ entrada: '09:00', saida: '18:00' }), [480, 60, true]);
  assert.deepEqual(ver({ entrada: '09:00', saida: '18:00' }, S), [540, 0, false]);
  assert.deepEqual(ver({ entrada: '09:00', saida: '15:00' }), [360, 0, false]); // até 6h não desconta
  assert.deepEqual(ver(full('09:00', '12:00', '13:00', '18:00')), [480, 60, false]);
  assert.deepEqual(ver(full('09:00', '13:00', '13:00', '18:00')), [540, 0, false]); // trabalhou sem almoço
  assert.deepEqual(ver(full('09:00', '18:00', '19:00', '21:00')), [600, 120, true]); // saiu às 18:00 e voltou
  assert.deepEqual(ver(varios(['09:00', '18:00'], ['19:00', '20:00'], ['20:30', '21:00'])), [570, 150, true]);
  assert.deepEqual(ver({ entrada: '09:00', saidaAlmoco: '18:00' }), [540, 0, false]); // em aberto: ainda não se sabe
});

test('almoço automático: previsão e trabalhado até agora', () => {
  const f = (rec, now) => H.dayForecast(rec, AUTO, now * 60);
  assert.deepEqual([12, 13.5, 17].map((h) => f({ entrada: '09:00' }, h).ateAgora), [180, 240, 420]);
  assert.equal(f({ entrada: '09:00' }, 12).saida, 18 * 60);
  const g = f({ entrada: '09:00', saidaAlmoco: '18:00', retornoAlmoco: '19:00' }, 20);
  assert.deepEqual([g.saida, g.total, g.ateAgora], [19 * 60, 480, 540]);
  assert.equal(H.exitTimeFor({ entrada: '09:00', saidaAlmoco: '18:00', retornoAlmoco: '19:00' }, 540, AUTO), 20 * 60);
});
