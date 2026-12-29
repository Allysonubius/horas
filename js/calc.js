/*
 * Regras de cálculo do registro de horas.
 * Sem dependência de DOM: usado pelo navegador (globalThis.Horas) e pelos testes (module.exports).
 * Todas as durações e horários são tratados em minutos.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Horas = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const VERSION = '2.9.0';

  const DEFAULT_SETTINGS = Object.freeze({
    metaMensal: 152 * 60, // 152:00
    jornadaDiaria: 8 * 60, // 08:00
    entradaPadrao: 9 * 60, // 09:00; a saída padrão é entrada + jornada + almoço (18:00)
    almocoPadrao: 60, // usado na previsão de saída enquanto o almoço não foi registrado
  });

  const TIPOS = Object.freeze({
    TRABALHO: 'trabalho',
    FOLGA: 'folga', // feriado/folga: não soma horas e não é dia de trabalho
    ABONO: 'abono', // atestado/abono: credita a jornada diária
  });

  const DIA = 24 * 60;
  const SEM_PAUSA = 6 * 60; // acima disso, um período único indica almoço não registrado
  const MAX_EXTRA = 12 * 60; // período maior que isso indica erro de digitação

  /** "08:30" -> 510. Retorna null para vazio ou inválido. */
  function parseTime(text) {
    if (typeof text !== 'string') return null;
    const m = /^(\d{1,2}):(\d{2})$/.exec(text.trim());
    if (!m) return null;
    const h = Number(m[1]);
    const min = Number(m[2]);
    if (h > 23 || min > 59) return null;
    return h * 60 + min;
  }

  /** "152:00" ou "8" (horas) -> minutos. Aceita durações acima de 24h. */
  function parseDuration(text) {
    if (typeof text !== 'string') return null;
    const m = /^(\d{1,4})(?::(\d{2}))?$/.exec(text.trim());
    if (!m) return null;
    const min = m[2] === undefined ? 0 : Number(m[2]);
    if (min > 59) return null;
    return Number(m[1]) * 60 + min;
  }

  /** 9120 -> "152:00"; -45 -> "-00:45"; com sinal: 30 -> "+00:30". */
  function formatDuration(minutes, withSign) {
    const abs = Math.abs(Math.round(minutes));
    const body = String(Math.floor(abs / 60)).padStart(2, '0') + ':' + String(abs % 60).padStart(2, '0');
    if (minutes < 0) return '-' + body;
    return withSign && minutes > 0 ? '+' + body : body;
  }

  /** Horário do dia (0..1439) -> "17:05". Fora do intervalo retorna null. */
  function formatClock(minutes) {
    if (minutes === null || minutes < 0 || minutes >= 24 * 60) return null;
    return formatDuration(minutes, false);
  }

  function isoDate(year, month, day) {
    return year + '-' + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0');
  }

  function daysInMonth(year, month) {
    return new Date(year, month, 0).getDate();
  }

  /** 0 = domingo ... 6 = sábado */
  function weekday(year, month, day) {
    return new Date(year, month - 1, day).getDay();
  }

  function isWeekend(year, month, day) {
    const w = weekday(year, month, day);
    return w === 0 || w === 6;
  }

  /** Domingo de Páscoa (algoritmo de Meeus/Jones/Butcher, calendário gregoriano). */
  function pascoa(year) {
    const a = year % 19;
    const b = Math.floor(year / 100);
    const c = year % 100;
    const d = Math.floor(b / 4);
    const e = b % 4;
    const f = Math.floor((b + 8) / 25);
    const g = Math.floor((b - f + 1) / 3);
    const h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4);
    const k = c % 4;
    const l = (32 + 2 * e + 2 * i - h - k) % 7;
    const m = Math.floor((a + 11 * h + 22 * l) / 451);
    const month = Math.floor((h + l - 7 * m + 114) / 31);
    const day = ((h + l - 7 * m + 114) % 31) + 1;
    return { month, day };
  }

  /**
   * Feriados nacionais do Brasil em um ano: { 'AAAA-MM-DD': nome }.
   * Com `incluirFacultativos`, inclui também Carnaval e Corpus Christi (pontos facultativos).
   * Feriados estaduais e municipais não são cobertos.
   */
  function feriados(year, incluirFacultativos) {
    const mapa = {};
    const fixo = (month, day, nome) => { mapa[isoDate(year, month, day)] = nome; };
    const p = pascoa(year);
    const movel = (offset, nome) => {
      const d = new Date(year, p.month - 1, p.day + offset);
      mapa[isoDate(d.getFullYear(), d.getMonth() + 1, d.getDate())] = nome;
    };
    fixo(1, 1, 'Confraternização Universal');
    fixo(4, 21, 'Tiradentes');
    fixo(5, 1, 'Dia do Trabalho');
    fixo(9, 7, 'Independência do Brasil');
    fixo(10, 12, 'Nossa Senhora Aparecida');
    fixo(11, 2, 'Finados');
    fixo(11, 15, 'Proclamação da República');
    if (year >= 2024) fixo(11, 20, 'Dia da Consciência Negra');
    fixo(12, 25, 'Natal');
    movel(-2, 'Sexta-feira Santa');
    if (incluirFacultativos) {
      movel(-48, 'Carnaval');
      movel(-47, 'Carnaval');
      movel(60, 'Corpus Christi');
    }
    return mapa;
  }

  /**
   * Avalia o registro de um dia, somando a jornada normal e as horas extras.
   * rec: { entrada, saidaAlmoco, retornoAlmoco, saida, tipo, extras: [{ inicio, fim }] } ou, no lugar
   * dos quatro horários, { periodos: [{ inicio, fim }], emPausa } para dias com várias entradas e saídas.
   * Retorna { minutes, regular, extra, lunch, complete, empty, errors[], extraErrors[], extraPending }.
   * - `minutes` = `regular` + `extra`; `complete`, `empty` e `errors` tratam só da jornada normal.
   * - `extra` aqui são só os lançamentos gravados em `extras` (fora da jornada, como os que passam da
   *   meia-noite). As horas extras do dia, acima da jornada, são apuradas em `horasExtras`.
   * - Um período extra inválido não é somado, mas não invalida o resto do dia.
   */
  function evaluateDay(rec, settings) {
    const normal = evaluateRegular(rec, settings);
    const ex = evaluateExtras(rec, normal.errors.length === 0);
    return {
      ...normal,
      minutes: normal.minutes + ex.minutes,
      regular: normal.minutes,
      extra: ex.minutes,
      extraErrors: ex.errors,
      extraPending: ex.pending,
    };
  }

  /** Lançamentos do dia em minutos e em ordem, ou null se o dia usa os quatro campos simples. */
  function periodosDe(rec) {
    if (!rec || !Array.isArray(rec.periodos)) return null;
    const lista = rec.periodos
      .map((p) => ({ ini: parseTime(p && p.inicio), fim: parseTime(p && p.fim) }))
      .filter((p) => p.ini !== null || p.fim !== null)
      .sort((a, b) => (a.ini === null ? a.fim : a.ini) - (b.ini === null ? b.fim : b.ini));
    return lista.length ? lista : null;
  }

  /**
   * Almoço a descontar quando ele não foi registrado (com `almocoAutomatico`): o dia tem um único
   * período de mais de 6 horas, ou o primeiro período já cobre a jornada inteira sem pausa.
   */
  function almocoNaoRegistrado(blocos, s) {
    if (!s.almocoAutomatico || !blocos.length || blocos[0].fim === null) return 0;
    const primeiro = blocos[0].fim - blocos[0].ini;
    const faltou = blocos.length === 1 ? primeiro > SEM_PAUSA : primeiro >= Math.max(s.jornadaDiaria, SEM_PAUSA);
    return faltou ? s.almocoPadrao : 0;
  }

  /** Jornada prevista para uma data: zero em fim de semana, feriado e folga. */
  function jornadaPrevista(iso, tipo, s) {
    const [y, m, d] = iso.split('-').map(Number);
    const livre = isWeekend(y, m, d) || !!(s.feriados && s.feriados[iso]);
    return livre || tipo === TIPOS.FOLGA ? 0 : s.jornadaDiaria;
  }

  /** Horas extras do dia: tudo o que passa da jornada prevista. No abono, só o que foi lançado. */
  function horasExtras(ev, tipo, expected) {
    return tipo === TIPOS.ABONO ? ev.extra : Math.max(ev.minutes - expected, 0);
  }

  const somaFechados = (lista) => lista.reduce((acc, p) => acc + (p.fim !== null ? p.fim - p.ini : 0), 0);

  /**
   * Jornada normal com várias entradas e saídas. Só o último lançamento pode estar sem saída.
   * O tempo entre uma saída e a entrada seguinte é pausa (`lunch`) e não conta como trabalho.
   * Com `emPausa`, todos os lançamentos estão fechados, mas a pessoa ainda volta: o dia não encerrou.
   */
  function evaluatePeriodos(lista, emPausa, s) {
    const errors = [];
    let lunch = 0;
    lista.forEach((p, i) => {
      if (p.ini === null) {
        errors.push('Saída ' + formatClock(p.fim) + ': informe a entrada.');
        return;
      }
      if (p.fim === null && i < lista.length - 1) {
        errors.push('Entrada ' + formatClock(p.ini) + ': informe a saída, pois há outro lançamento depois.');
      }
      if (p.fim !== null && p.fim <= p.ini) {
        errors.push('Lançamento ' + formatClock(p.ini) + ' às ' + formatClock(p.fim) + ': a saída deve ser depois da entrada.');
      }
      const antes = lista[i - 1];
      if (antes && antes.ini !== null && antes.fim !== null) {
        if (p.ini < antes.fim) errors.push('Entrada ' + formatClock(p.ini) + ': coincide com o lançamento anterior.');
        else lunch += p.ini - antes.fim;
      }
    });
    if (errors.length) return { minutes: 0, lunch: 0, complete: false, empty: false, errors };
    const complete = lista[lista.length - 1].fim !== null && !emPausa;
    const auto = lista.length === 1 && !complete ? 0 : almocoNaoRegistrado(lista, s);
    return { minutes: somaFechados(lista) - auto, lunch: lunch + auto, lunchAuto: auto > 0, complete, empty: false, errors };
  }

  /**
   * Como o dia fecha para somar `target` minutos: { retorno, saida, total }.
   * Em pausa, considera a volta agora (`nowMinutes`) ou, sem essa informação, logo após a última saída.
   */
  function fecharPeriodos(lista, target, nowMinutes, s) {
    const ultimo = lista[lista.length - 1];
    const feito = somaFechados(lista) - (lista.length > 1 ? almocoNaoRegistrado(lista, s) : 0);
    const falta = Math.max(target - feito, 0);
    if (ultimo.fim === null) return { retorno: null, saida: ultimo.ini + falta, total: feito + falta };
    if (!falta) return { retorno: null, saida: ultimo.fim, total: feito };
    const retorno = Math.max(ultimo.fim, typeof nowMinutes === 'number' ? nowMinutes : 0);
    return { retorno, saida: retorno + falta, total: feito + falta };
  }

  /**
   * Horas extras do dia. Um fim menor que o início significa que o período terminou no dia seguinte.
   * Períodos que coincidem com a jornada normal ou entre si são recusados, para não contar em dobro.
   * O horário de almoço não faz parte da jornada, então pode ser registrado como extra.
   */
  function evaluateExtras(rec, regularValido) {
    const r = rec || {};
    const lista = Array.isArray(r.extras) ? r.extras : [];
    const ocupado = [];
    const periodos = periodosDe(r);
    if (regularValido && periodos && (r.tipo || TIPOS.TRABALHO) === TIPOS.TRABALHO) {
      for (const p of periodos) ocupado.push([p.ini, p.fim !== null ? p.fim : p.ini + 1]);
    } else if (regularValido && (r.tipo || TIPOS.TRABALHO) === TIPOS.TRABALHO) {
      const e = parseTime(r.entrada);
      const sa = parseTime(r.saidaAlmoco);
      const ra = parseTime(r.retornoAlmoco);
      const sd = parseTime(r.saida);
      // Sem o horário final, só o instante de início é conhecido.
      const bloco = (ini, fim) => { if (ini !== null) ocupado.push([ini, fim !== null ? fim : ini + 1]); };
      if (sa !== null) {
        bloco(e, sa);
        bloco(ra, sd);
      } else {
        bloco(e, sd);
      }
    }

    const aceitos = [];
    const errors = [];
    let minutes = 0;
    let pending = false;
    const coincide = (blocos, ini, fim) => blocos.some(([a, b]) => ini < b && a < fim);
    for (const item of lista) {
      const ini = parseTime(item && item.inicio);
      let fim = parseTime(item && item.fim);
      if (ini === null && fim === null) continue;
      if (ini === null) {
        errors.push('Saída ' + item.fim + ': informe a entrada.');
        continue;
      }
      if (fim === null) {
        pending = true;
        continue;
      }
      const nome = 'Lançamento ' + item.inicio + ' às ' + item.fim + ': ';
      if (fim < ini) fim += DIA;
      if (fim === ini) errors.push(nome + 'entrada e saída são iguais.');
      else if (fim - ini > MAX_EXTRA) errors.push(nome + 'período de mais de 12 horas, confira os horários.');
      else if (coincide(ocupado, ini, fim)) errors.push(nome + 'coincide com outro lançamento do dia.');
      else if (coincide(aceitos, ini, fim)) errors.push(nome + 'coincide com outro lançamento do dia.');
      else {
        aceitos.push([ini, fim]);
        minutes += fim - ini;
      }
    }
    return { minutes, errors, pending };
  }

  /**
   * Jornada normal do dia: { minutes, lunch, complete, empty, errors[] }.
   * - `lunch` é a duração do almoço registrado.
   * - Almoço é opcional, mas saída e retorno do almoço precisam ser informados juntos.
   */
  function evaluateRegular(rec, settings) {
    const s = settings || DEFAULT_SETTINGS;
    const r = rec || {};
    const tipo = r.tipo || TIPOS.TRABALHO;
    if (tipo === TIPOS.FOLGA) return { minutes: 0, lunch: 0, complete: true, empty: false, errors: [] };
    if (tipo === TIPOS.ABONO) return { minutes: s.jornadaDiaria, lunch: 0, complete: true, empty: false, errors: [] };

    const periodos = periodosDe(r);
    if (periodos) return evaluatePeriodos(periodos, r.emPausa === true, s);

    const e = parseTime(r.entrada);
    const sa = parseTime(r.saidaAlmoco);
    const ra = parseTime(r.retornoAlmoco);
    const sd = parseTime(r.saida);
    const errors = [];

    if (e === null && sa === null && ra === null && sd === null) {
      return { minutes: 0, lunch: 0, complete: false, empty: true, errors };
    }
    if (e === null) errors.push('Informe a entrada.');
    if ((sa === null) !== (ra === null) && sd !== null) {
      errors.push('Informe saída e retorno do almoço (ou deixe os dois em branco).');
    }
    if (e !== null && sa !== null && sa <= e) errors.push('Saída para o almoço deve ser depois da entrada.');
    if (sa !== null && ra !== null && ra < sa) errors.push('Retorno do almoço deve ser depois da saída para o almoço.');
    if (sa === null && ra !== null) errors.push('Informe a saída para o almoço.');
    const lastBeforeExit = ra !== null ? ra : sa !== null ? sa : e;
    if (sd !== null && lastBeforeExit !== null && sd <= lastBeforeExit) {
      errors.push('Saída deve ser depois dos horários anteriores.');
    }
    if (errors.length) return { minutes: 0, lunch: 0, complete: false, empty: false, errors };

    // Almoço registrado (saída e retorno): não conta como hora trabalhada.
    const blocos = sa === null ? [{ ini: e, fim: sd }] : ra === null ? [] : [{ ini: e, fim: sa }, { ini: ra, fim: sd }];
    const auto = almocoNaoRegistrado(blocos, s);
    const lunch = (sa !== null && ra !== null ? ra - sa : 0) + auto;
    if (sd === null) {
      // Dia em andamento: contabiliza apenas o período da manhã, se já encerrado.
      const partial = sa !== null ? sa - e - auto : 0;
      return { minutes: partial, lunch, lunchAuto: auto > 0, complete: false, empty: false, errors };
    }
    return { minutes: sd - e - lunch, lunch, lunchAuto: auto > 0, complete: true, empty: false, errors };
  }

  /**
   * Horário de saída necessário para cumprir `targetMinutes` de trabalho no dia.
   * Enquanto o retorno do almoço não foi registrado, assume `almocoPadrao`.
   * Retorna minutos do dia (pode passar de 23:59 ou ficar antes do último registro) ou null sem entrada.
   */
  function exitTimeFor(rec, targetMinutes, settings, nowMinutes) {
    const s = settings || DEFAULT_SETTINGS;
    const r = rec || {};
    const periodos = periodosDe(r);
    if (periodos) return fecharPeriodos(periodos, targetMinutes, nowMinutes, s).saida;
    const e = parseTime(r.entrada);
    if (e === null) return null;
    const sa = parseTime(r.saidaAlmoco);
    const ra = parseTime(r.retornoAlmoco);
    let exit;
    if (sa !== null && ra !== null) exit = ra + (targetMinutes - (sa - e)) + almocoNaoRegistrado([{ ini: e, fim: sa }, {}], s);
    else if (sa !== null) exit = sa + s.almocoPadrao + (targetMinutes - (sa - e));
    else exit = e + s.almocoPadrao + targetMinutes;
    const floor = ra !== null ? ra : sa !== null ? sa : e;
    return Math.max(exit, floor);
  }

  /**
   * Resumo do mês.
   * days: mapa { 'AAAA-MM-DD': registro }
   * todayISO: data de hoje, usada para contar os dias úteis restantes.
   * settings.feriados (opcional): mapa { 'AAAA-MM-DD': nome }. Feriado conta como dia sem jornada,
   * igual a um fim de semana: não entra nos dias úteis e o que for trabalhado vira saldo.
   */
  function summarizeMonth(year, month, days, settings, todayISO) {
    const s = settings || DEFAULT_SETTINGS;
    const map = days || {};
    let worked = 0;
    let balance = 0; // saldo frente à jornada diária, só em dias concluídos
    let daysDone = 0;
    let remainingWorkdays = 0;
    let invalidDays = 0;
    let lunchTotal = 0;
    let extraTotal = 0;
    const perDay = [];

    for (let d = 1; d <= daysInMonth(year, month); d++) {
      const iso = isoDate(year, month, d);
      const rec = map[iso] || {};
      const tipo = rec.tipo || TIPOS.TRABALHO;
      const weekend = isWeekend(year, month, d);
      const feriado = (s.feriados && s.feriados[iso]) || null;
      const livre = weekend || !!feriado; // dia sem jornada prevista
      const ev = evaluateDay(rec, s);
      const expected = jornadaPrevista(iso, tipo, s);
      const extra = horasExtras(ev, tipo, expected);
      // Dia só com lançamentos fora da jornada (por exemplo, noturno) também está encerrado.
      const complete = ev.complete || (ev.empty && ev.extra > 0 && !ev.extraPending);
      let dayBalance = null;

      if (ev.errors.length || ev.extraErrors.length) invalidDays++;
      worked += ev.minutes;
      lunchTotal += ev.lunch;
      extraTotal += extra;
      if (complete && tipo !== TIPOS.FOLGA) {
        dayBalance = ev.minutes - expected;
        daysDone++;
      } else if (tipo === TIPOS.FOLGA && extra) {
        dayBalance = extra; // trabalho em dia de folga
      }
      if (dayBalance !== null) balance += dayBalance;
      const pending = !complete && !livre && tipo === TIPOS.TRABALHO;
      if (pending && (!todayISO || iso >= todayISO)) remainingWorkdays++;

      perDay.push({ iso, day: d, weekend, feriado, livre, tipo, expected, balance: dayBalance, ...ev, complete, extra });
    }

    const missing = Math.max(s.metaMensal - worked, 0);
    const projected = worked + remainingWorkdays * s.jornadaDiaria;
    // Horas do dia em andamento, até o limite da jornada, já contadas em `worked` não entram duas vezes na projeção.
    const inProgress = perDay.filter((p) => !p.complete && !p.livre && p.tipo === TIPOS.TRABALHO
      && (!todayISO || p.iso >= todayISO)).reduce((acc, p) => acc + Math.min(p.minutes, s.jornadaDiaria), 0);

    return {
      worked,
      goal: s.metaMensal,
      missing,
      surplus: Math.max(worked - s.metaMensal, 0),
      balance,
      daysDone,
      remainingWorkdays,
      invalidDays,
      lunchTotal,
      extraTotal,
      // média de horas por dia útil restante para fechar a meta (null se não há dias restantes)
      // (inclui o que já foi trabalhado hoje, para valer como total do dia em andamento)
      requiredPerDay: remainingWorkdays > 0 ? Math.ceil((missing + inProgress) / remainingWorkdays) : null,
      projected: projected - inProgress,
      perDay,
    };
  }

  /**
   * Comparativo dos meses de um ano.
   * configFor(year, month) devolve as regras do mês, pois a meta pode variar.
   * months[]: { month, registros, situacao, worked, regular, extra, goal, balance, percent, diff }.
   * - `situacao`: 'fechado', 'andamento' (mês atual) ou 'futuro'.
   * - `diff`: diferença para o mês anterior, só em mês fechado e quando os dois têm registros.
   * Os totais consideram só os meses com registros; a média, só os já fechados (ou o atual, se for o único).
   */
  function summarizeYear(year, days, configFor, todayISO) {
    const atual = todayISO.slice(0, 7);
    const resumir = (y, m) => {
      const sum = summarizeMonth(y, m, days, configFor(y, m), todayISO);
      const chave = isoDate(y, m, 1).slice(0, 7);
      return {
        month: m,
        registros: sum.perDay.some((p) => !p.empty || p.extra > 0),
        situacao: chave < atual ? 'fechado' : chave === atual ? 'andamento' : 'futuro',
        worked: sum.worked,
        regular: sum.worked - sum.extraTotal,
        extra: sum.extraTotal,
        goal: sum.goal,
        balance: sum.balance,
        percent: sum.goal > 0 ? Math.round((sum.worked / sum.goal) * 100) : 100,
        diff: null,
      };
    };
    const months = [];
    let anterior = resumir(year - 1, 12);
    for (let m = 1; m <= 12; m++) {
      const mes = resumir(year, m);
      if (mes.registros && anterior.registros && mes.situacao === 'fechado') mes.diff = mes.worked - anterior.worked;
      months.push(mes);
      anterior = mes;
    }

    const ativos = months.filter((m) => m.registros);
    const fechados = ativos.filter((m) => m.situacao === 'fechado');
    const base = fechados.length ? fechados : ativos;
    const soma = (lista, campo) => lista.reduce((acc, m) => acc + m[campo], 0);
    return {
      months,
      ativos: ativos.length,
      fechados: fechados.length,
      metasAtingidas: ativos.filter((m) => m.worked >= m.goal).length,
      worked: soma(ativos, 'worked'),
      regular: soma(ativos, 'regular'),
      extra: soma(ativos, 'extra'),
      goal: soma(ativos, 'goal'),
      balance: soma(ativos, 'balance'),
      average: base.length ? Math.round(soma(base, 'worked') / base.length) : 0,
      best: ativos.reduce((acc, m) => (m.worked > (acc ? acc.worked : 0) ? m : acc), null),
    };
  }

  /**
   * Previsão de como o dia fecha, a partir do que já foi digitado.
   * Os horários ainda não informados são estimados para cumprir a jornada: almoço na metade da
   * jornada, com a duração padrão, e saída ao completar as horas do dia.
   * nowMinutes (opcional): horário atual, para calcular o que já foi trabalhado até agora.
   * Retorna null sem entrada. Em `previsto`, true indica horário estimado (não digitado).
   */
  function dayForecast(rec, settings, nowMinutes) {
    const s = settings || DEFAULT_SETTINGS;
    const r = rec || {};
    const periodos = periodosDe(r);
    if (periodos) {
      const ultimo = periodos[periodos.length - 1];
      const ev = evaluatePeriodos(periodos, r.emPausa === true, s);
      if (ev.errors.length) return null;
      const f = ev.complete ? { retorno: null, saida: ultimo.fim, total: ev.minutes } : fecharPeriodos(periodos, s.jornadaDiaria, nowMinutes, s);
      const correndo = ultimo.fim === null && typeof nowMinutes === 'number' ? Math.max(nowMinutes - ultimo.ini, 0) : 0;
      return {
        entrada: periodos[0].ini,
        saidaAlmoco: null,
        retornoAlmoco: null,
        saida: f.saida,
        almoco: ev.lunch + (f.retorno !== null ? f.retorno - ultimo.fim : 0),
        total: f.total,
        previsto: { saidaAlmoco: false, retornoAlmoco: false, saida: !ev.complete },
        ateAgora: typeof nowMinutes === 'number' ? ev.minutes + correndo : null,
      };
    }
    const e = parseTime(r.entrada);
    if (e === null) return null;
    const reg = { sa: parseTime(r.saidaAlmoco), ra: parseTime(r.retornoAlmoco), sd: parseTime(r.saida) };
    let { sa, ra, sd } = reg;
    const previsto = { saidaAlmoco: false, retornoAlmoco: false, saida: false };
    const blocos = sa === null ? [{ ini: e, fim: sd }] : ra === null ? [] : [{ ini: e, fim: sa }, { ini: ra, fim: sd }];
    const auto = almocoNaoRegistrado(blocos, s);

    if (sd === null) {
      if (sa === null && ra === null && s.almocoPadrao > 0) {
        sa = e + Math.floor(s.jornadaDiaria / 2);
        previsto.saidaAlmoco = true;
      }
      if (sa !== null && ra === null) {
        ra = sa + s.almocoPadrao;
        previsto.retornoAlmoco = true;
      }
      const manha = sa !== null ? sa - e - auto : 0;
      sd = Math.max((ra !== null ? ra : e) + (s.jornadaDiaria - manha), ra !== null ? ra : e);
      previsto.saida = true;
    }
    const almoco = (sa !== null && ra !== null ? ra - sa : 0) + auto;

    let ateAgora = null;
    if (typeof nowMinutes === 'number') {
      const ate = (inicio) => Math.max(nowMinutes - inicio, 0);
      if (reg.sd !== null) ateAgora = reg.sd - e - almoco;
      else if (reg.ra !== null && reg.sa !== null) ateAgora = (reg.sa - e) + ate(reg.ra) - auto;
      else if (reg.sa !== null) ateAgora = reg.sa - e;
      else {
        // Almoço automático: a parte do intervalo previsto que já passou não conta como trabalho.
        const intervalo = s.almocoAutomatico && previsto.saidaAlmoco ? Math.min(ate(sa), s.almocoPadrao) : 0;
        ateAgora = ate(e) - intervalo;
      }
    }
    return { entrada: e, saidaAlmoco: sa, retornoAlmoco: ra, saida: sd, almoco, total: sd - e - almoco, previsto, ateAgora };
  }

  /**
   * Sugestões de saída para um dia em andamento.
   * balanceBefore: saldo acumulado nos demais dias concluídos do mês.
   */
  function exitSuggestions(rec, balanceBefore, settings, nowMinutes) {
    const s = settings || DEFAULT_SETTINGS;
    const normal = exitTimeFor(rec, s.jornadaDiaria, s, nowMinutes);
    if (normal === null) return null;
    const target = Math.max(s.jornadaDiaria - balanceBefore, 0);
    return {
      normal, // cumpre exatamente a jornada diária
      compensated: exitTimeFor(rec, target, s, nowMinutes), // zera o saldo acumulado (sai antes se positivo, depois se negativo)
      compensatedTarget: target,
    };
  }

  return {
    VERSION,
    DEFAULT_SETTINGS,
    TIPOS,
    parseTime,
    parseDuration,
    formatDuration,
    formatClock,
    isoDate,
    daysInMonth,
    weekday,
    isWeekend,
    pascoa,
    feriados,
    evaluateDay,
    jornadaPrevista,
    horasExtras,
    exitTimeFor,
    summarizeMonth,
    summarizeYear,
    exitSuggestions,
    dayForecast,
  };
});
