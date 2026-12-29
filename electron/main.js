'use strict';
/*
 * Processo principal do aplicativo desktop.
 * Os registros ficam cifrados em <dados do usuário>/dados.json, fora da pasta do programa e do
 * repositório. A chave só existe em memória enquanto o aplicativo está desbloqueado.
 */
const { app, BrowserWindow, Menu, Tray, ipcMain, nativeImage, net, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const cofre = require('./cofre.js');
const atualizacoes = require('./atualizacoes.js');

const ROOT = path.join(__dirname, '..');
const MAX_BYTES = 20 * 1024 * 1024;

// HORAS_DATA_DIR permite usar outra pasta de dados (testes ou perfil separado).
if (process.env.HORAS_DATA_DIR) app.setPath('userData', path.resolve(process.env.HORAS_DATA_DIR));

const prefsFile = () => path.join(app.getPath('userData'), 'preferencias.json');
const dataFile = () => path.join(app.getPath('userData'), 'dados.json');

let envelope = null; // conteúdo cifrado, como está em disco
let chave = null; // chave de dados; null = bloqueado
let legado = null; // dados sem senha gravados por versões anteriores, aguardando a criação da senha
let falhas = 0;
let fila = Promise.resolve();
let atualizacao = { estado: 'inativo' };
let atualizador = null;
let preferencias = atualizacoes.PADRAO;
let relogioAtualizacao = null;
let bandeja = null;

/** Lê o arquivo de dados (ou a cópia de segurança, se o principal estiver corrompido). */
function carregarArquivo() {
  envelope = null;
  legado = null;
  for (const file of [dataFile(), dataFile() + '.bak']) {
    try {
      const text = fs.readFileSync(file, 'utf8');
      const obj = JSON.parse(text);
      if (cofre.ehCofre(obj)) envelope = obj;
      else legado = text;
      return;
    } catch (err) {
      if (err.code !== 'ENOENT') console.error('Falha ao ler ' + file + ': ' + err.message);
    }
  }
}

/** Grava de forma atômica (arquivo temporário + rename) e mantém a versão anterior em .bak. */
function gravarArquivo(conteudo, manterAnterior) {
  const file = dataFile();
  const gravar = async () => {
    await fs.promises.mkdir(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp';
    await fs.promises.writeFile(tmp, conteudo, 'utf8');
    if (manterAnterior) {
      await fs.promises.copyFile(file, file + '.bak').catch((err) => {
        if (err.code !== 'ENOENT') throw err;
      });
    } else {
      // A versão anterior não era cifrada: não pode sobrar em disco.
      await fs.promises.rm(file + '.bak', { force: true });
    }
    await fs.promises.rename(tmp, file);
  };
  fila = fila.then(gravar, gravar);
  return fila;
}

const persistir = (manterAnterior) => gravarArquivo(JSON.stringify(envelope), manterAnterior);

function origemConfiavel(event) {
  const frame = event.senderFrame;
  return !!frame && frame.url.startsWith('file://');
}

/** Atraso crescente após tentativas erradas, para dificultar adivinhação. */
function penalidade() {
  const ms = Math.min(falhas * 500, 5000);
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Registra um handler que responde { ok: true, ... } ou { ok: false, erro }. */
function responder(canal, fn) {
  ipcMain.handle(canal, async (event, ...args) => {
    if (!origemConfiavel(event)) return { ok: false, erro: 'Origem não permitida.' };
    try {
      return { ok: true, ...(await fn(...args)) };
    } catch (err) {
      if (!(err instanceof cofre.SenhaIncorreta)) console.error(canal + ': ' + err.message);
      return { ok: false, erro: err.message };
    }
  });
}

function registrarIpc() {
  // Chamado a cada carga da página: recarregar a interface sempre volta ao estado bloqueado.
  ipcMain.on('cofre:estado', (event) => {
    chave = null;
    if (origemConfiavel(event)) carregarArquivo();
    event.returnValue = envelope ? 'bloqueado' : 'novo';
  });
  ipcMain.on('dados:caminho', (event) => {
    event.returnValue = origemConfiavel(event) ? dataFile() : '';
  });

  responder('cofre:criar', async (senha) => {
    if (envelope) throw new Error('Já existe uma senha configurada.');
    const novo = await cofre.criar(senha, legado);
    envelope = novo.envelope;
    chave = novo.chave;
    await persistir(false);
    const dados = legado;
    legado = null;
    return { codigo: novo.codigo, dados };
  });

  const tentar = async (abrir) => {
    if (!envelope) throw new Error('Nenhuma senha configurada.');
    await penalidade();
    try {
      const aberto = await abrir();
      falhas = 0;
      return aberto;
    } catch (err) {
      if (err instanceof cofre.SenhaIncorreta) falhas++;
      throw err;
    }
  };

  responder('cofre:abrir', async (senha) => {
    const aberto = await tentar(() => cofre.abrir(envelope, senha));
    chave = aberto.chave;
    return { dados: aberto.json };
  });

  responder('cofre:recuperar', async (codigo, novaSenha) => {
    const aberto = await tentar(() => cofre.abrirComCodigo(envelope, codigo));
    envelope = await cofre.definirSenha(envelope, aberto.chave, novaSenha);
    chave = aberto.chave;
    await persistir(true);
    return { dados: aberto.json };
  });

  responder('cofre:trocar-senha', async (atual, nova) => {
    if (!chave) throw new Error('Aplicativo bloqueado.');
    await tentar(() => cofre.abrir(envelope, atual));
    envelope = await cofre.definirSenha(envelope, chave, nova);
    await persistir(true);
    return {};
  });

  responder('dados:salvar', async (json) => {
    if (!chave) throw new Error('Aplicativo bloqueado.');
    if (typeof json !== 'string' || json.length > MAX_BYTES) throw new Error('Conteúdo inválido.');
    JSON.parse(json);
    envelope = cofre.gravarDados(envelope, chave, json);
    await persistir(true);
    return {};
  });

  responder('atualizacao:atual', async () => atualizacao);
  responder('atualizacao:verificar', async () => {
    if (!atualizador) throw new Error('A atualização só funciona no aplicativo instalado.');
    await verificarAtualizacao();
    return {};
  });
  responder('atualizacao:baixar', async () => {
    if (!atualizador || atualizacao.estado !== 'disponivel') throw new Error('Nenhuma atualização disponível.');
    baixarAtualizacao();
    return {};
  });
  responder('preferencias:ler', async () => ({ preferencias }));
  responder('preferencias:salvar', async (novas) => {
    const limpas = atualizacoes.normalizar(novas);
    await fs.promises.writeFile(prefsFile(), JSON.stringify(limpas, null, 2), 'utf8');
    preferencias = limpas;
    aplicarPreferencias();
    return { preferencias };
  });
  responder('releases:listar', async () => {
    let resposta;
    try {
      resposta = await net.fetch(atualizacoes.API_RELEASES, {
        headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(15000),
      });
    } catch (err) {
      throw new Error('Não foi possível consultar as releases. Verifique a conexão com a internet.');
    }
    if (!resposta.ok) throw new Error('O GitHub não respondeu à consulta (código ' + resposta.status + '). Tente mais tarde.');
    return { releases: atualizacoes.listarReleases(await resposta.json()) };
  });
  responder('releases:abrir', async (tag) => {
    await shell.openExternal(atualizacoes.urlRelease(tag));
    return {};
  });
  responder('atualizacao:instalar', async () => {
    if (!atualizador || atualizacao.estado !== 'pronta') throw new Error('Nenhuma atualização pronta.');
    await fila.catch(() => {});
    chave = null;
    setImmediate(() => atualizador.quitAndInstall(true, true));
    return {};
  });

  responder('cofre:bloquear', async () => {
    await bloquear();
    return {};
  });
}

/**
 * Atualização: consulta a release mais recente do repositório no GitHub. Por padrão, verifica ao
 * abrir, baixa em segundo plano e instala ao fechar o aplicativo (ou quando a pessoa pedir); as
 * preferências mudam quando verificar e se o download depende de um pedido.
 * Só funciona no aplicativo instalado. Sem internet, a verificação não impede o uso.
 */
function avisarAtualizacao(info) {
  atualizacao = { verificadoEm: atualizacao.verificadoEm, ...info };
  for (const win of BrowserWindow.getAllWindows()) win.webContents.send('atualizacao:estado', atualizacao);
}

function carregarPreferencias() {
  try {
    preferencias = atualizacoes.normalizar(JSON.parse(fs.readFileSync(prefsFile(), 'utf8')));
  } catch (err) {
    preferencias = atualizacoes.PADRAO; // primeira execução ou arquivo inválido
  }
}

async function verificarAtualizacao() {
  if (!atualizador || ['verificando', 'baixando', 'pronta'].includes(atualizacao.estado)) return;
  await atualizador.checkForUpdates().catch(() => {}); // o evento 'error' já avisa a interface
}

function baixarAtualizacao() {
  avisarAtualizacao({ estado: 'baixando', versao: atualizacao.versao });
  atualizador.downloadUpdate().catch(() => {});
}

function aplicarPreferencias() {
  if (!atualizador) return;
  atualizador.autoDownload = preferencias.automatico;
  clearInterval(relogioAtualizacao);
  if (preferencias.verificar === 'periodico') {
    relogioAtualizacao = setInterval(verificarAtualizacao, atualizacoes.INTERVALO_MS);
  }
  if (preferencias.automatico && atualizacao.estado === 'disponivel') baixarAtualizacao();
}

function iniciarAtualizacao() {
  if (!app.isPackaged || process.env.HORAS_SEM_ATUALIZACAO) return;
  try {
    atualizador = require('electron-updater').autoUpdater;
  } catch (err) {
    console.error('Atualizador indisponível: ' + err.message);
    return;
  }
  atualizador.autoInstallOnAppQuit = true;
  atualizador.allowPrerelease = false;
  atualizador.allowDowngrade = false;
  atualizador.on('checking-for-update', () => avisarAtualizacao({ estado: 'verificando' }));
  atualizador.on('update-not-available', () => avisarAtualizacao({ estado: 'atualizado', verificadoEm: Date.now() }));
  atualizador.on('update-available', (info) => avisarAtualizacao({
    estado: atualizador.autoDownload ? 'baixando' : 'disponivel', versao: info.version, verificadoEm: Date.now(),
  }));
  atualizador.on('download-progress', (p) => {
    avisarAtualizacao({ estado: 'baixando', versao: atualizacao.versao, progresso: Math.round(p.percent) });
  });
  atualizador.on('update-downloaded', (info) => avisarAtualizacao({ estado: 'pronta', versao: info.version }));
  atualizador.on('error', (err) => {
    console.error('Atualização: ' + (err && err.message));
    if (atualizacao.estado !== 'pronta') avisarAtualizacao({ estado: 'erro' });
  });
  aplicarPreferencias();
  if (preferencias.verificar !== 'manual') verificarAtualizacao();
}

/** Descarta a chave da memória e volta à tela de senha. */
async function bloquear() {
  await fila.catch(() => {});
  chave = null;
  const [win] = BrowserWindow.getAllWindows();
  if (win) win.webContents.reload();
}

/** Traz a janela de volta, esteja ela minimizada ou recolhida na bandeja. */
function mostrarJanela() {
  const [win] = BrowserWindow.getAllWindows();
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

/**
 * Ícone na bandeja do sistema (ao lado do relógio). Ao minimizar, a janela sai da barra de
 * tarefas e fica só na bandeja; um clique no ícone a traz de volta.
 */
function criarBandeja() {
  const icone = nativeImage.createFromPath(path.join(ROOT, 'build', 'icon.png')).resize({ width: 32, height: 32 });
  bandeja = new Tray(icone);
  bandeja.setToolTip('Registro de Horas');
  bandeja.setContextMenu(Menu.buildFromTemplate([
    { label: 'Abrir', click: mostrarJanela },
    { label: 'Bloquear', click: () => bloquear() },
    { type: 'separator' },
    { label: 'Sair', click: () => app.quit() },
  ]));
  bandeja.on('click', mostrarJanela);
}

function criarJanela() {
  const win = new BrowserWindow({
    width: 1180,
    height: 820,
    minWidth: 720,
    minHeight: 520,
    show: false,
    autoHideMenuBar: true,
    title: 'Registro de Horas',
    icon: path.join(ROOT, 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // O aplicativo só exibe a própria interface: links externos abrem no navegador padrão.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.once('ready-to-show', () => win.show());
  win.on('minimize', () => {
    if (bandeja) win.hide();
  });
  win.loadFile(path.join(ROOT, 'index.html'));
  return win;
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', mostrarJanela);

  registrarIpc();

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    carregarPreferencias();
    criarJanela();
    criarBandeja();
    iniciarAtualizacao();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) criarJanela();
    });
  });

  // Garante que a última gravação termine antes de encerrar.
  let encerrando = false;
  app.on('before-quit', (event) => {
    if (encerrando) return;
    encerrando = true;
    event.preventDefault();
    fila.catch(() => {}).finally(() => app.quit());
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
