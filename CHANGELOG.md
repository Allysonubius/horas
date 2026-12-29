# Changelog

Todas as mudanças relevantes deste projeto são registradas aqui.
O formato segue o [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/) e o projeto adota [Versionamento Semântico](https://semver.org/lang/pt-BR/).

## [2.9.0] - 2026-12-29

### Adicionado

- Botão "Resumo de extras" na tela Registro: gera um texto simples com os dias que tiveram hora extra no mês, os horários, a observação de cada dia e o total, pronto para copiar e enviar para aprovação.

## [2.8.0] - 2026-12-29

### Adicionado

- Dias com hora extra aparecem em verde na tabela, com o tempo extra em destaque e a quantidade de dias na legenda.
- Horário padrão por empresa: entrada às 09:00, jornada de 08:00 e almoço de 01:00, ou seja, 09:00 às 18:00. Pode ser alterado na tela Empresas.
- Botão "Usar 09:00 às 18:00" na janela de lançamentos, para preencher o dia padrão.
- Desconto automático do almoço quando ele não é registrado em um dia com mais de 6 horas seguidas. Pode ser desligado na tela Empresas.

### Alterado

- Hora extra passa a ser automática: tudo o que ultrapassa a jornada do dia. Não é mais preciso marcar o lançamento como "Hora extra". Em fins de semana, feriados e folgas, todo o tempo trabalhado conta como extra.
- A janela de lançamentos tem uma lista única de entradas e saídas, e aceita período que termina no dia seguinte.
- Os totais de dias já registrados são recalculados com as novas regras; os horários gravados não mudam.

## [2.7.0] - 2026-12-29

### Adicionado

- Tela "Comparativo": gráfico com as horas normais e extras de cada mês do ano frente à meta, e tabela com total, percentual da meta, saldo e diferença para o mês anterior. Clicar em um mês abre os seus registros.
- Resumo do ano: total, média por mês, mês com mais horas e saldo.
- Linha de total no fim da tabela de dias.

### Alterado

- Nova interface, com menu lateral e telas separadas: Registro, Comparativo, Empresas e Configurações.
- O painel "Hoje" mostra os horários e totais em destaque, no lugar da lista de frases, e tem um botão para lançar as horas do dia.
- Tabela de dias mais limpa: os campos só ganham moldura ao passar o mouse ou digitar, e o cabeçalho acompanha a rolagem.
- Backup, senha e atualizações ficam em Configurações; metas e regras de cada empresa ficam em Empresas.

## [2.6.0] - 2026-12-29

### Adicionado

- Várias entradas e saídas no mesmo dia: o botão da coluna "Lançamentos" abre uma janela para registrar até 20 entradas e saídas, com o total, as pausas e a saída prevista calculados enquanto se digita.
- Opção "Estou em pausa, ainda volto neste dia", para o dia não ser dado como encerrado entre uma saída e a próxima entrada.
- O CSV inclui a lista de lançamentos de cada dia.

### Alterado

- As horas extras passam a ser registradas na mesma janela, marcando o lançamento como "Hora extra". Os registros já feitos são mantidos.
- A coluna "Almoço" passa a se chamar "Pausas" e soma todos os intervalos do dia.
- A janela do aplicativo abre um pouco mais larga.

## [2.5.0] - 2026-12-29

### Adicionado

- Horas extras: cada dia aceita até 10 períodos de início e fim, na nova coluna "Extras". Elas somam ao total do dia, à meta e ao saldo, e aparecem separadas no resumo do mês, na visão geral das empresas e no CSV.
- Hora extra pode terminar no dia seguinte (por exemplo, 22:00 às 01:00).
- Aviso quando um período extra coincide com a jornada normal ou com outro período, para não contar em dobro.
- Seção "Atualizações e releases": escolha de quando verificar novas versões (ao abrir, também a cada 4 horas, ou somente a pedido), opção de só avisar em vez de baixar e instalar, botão "Verificar agora" e histórico de versões com as notas de cada release.

## [2.4.0] - 2026-11-13

### Adicionado

- Previsão do dia conforme os horários são digitados: abaixo de cada campo ainda vazio aparece o horário previsto (saída para o almoço, retorno e saída) para fechar a jornada.
- Resumo da previsão em cada dia em andamento: almoço, saída e total do dia.
- No painel "Hoje": previsão completa do dia, horas trabalhadas até agora (atualizadas sozinhas) e como o mês fica se o dia fechar como previsto.

## [2.3.0] - 2026-11-12

### Adicionado

- Ícone na bandeja do sistema (ao lado do relógio). Ao minimizar, o aplicativo sai da barra de tarefas e continua aberto na bandeja; um clique no ícone traz a janela de volta.
- Menu do ícone com as opções Abrir, Bloquear e Sair.

## [2.2.0] - 2026-11-12

### Adicionado

- Atualização automática: ao abrir, o aplicativo consulta a release mais recente no GitHub, baixa em segundo plano e instala ao fechar. Não é mais preciso baixar o instalador a cada versão.
- Feriados nacionais identificados automaticamente, inclusive a Sexta-feira Santa. Feriados não contam como dia útil na meta.
- Opção por empresa para incluir os pontos facultativos (Carnaval e Corpus Christi) ou desativar os feriados automáticos.
- Legenda e etiqueta com o nome do feriado na tabela de dias.

### Alterado

- Fins de semana, feriados e o dia de hoje têm cores mais destacadas.

## [2.1.0] - 2026-11-12

### Adicionado

- Senha do aplicativo, configurada na primeira abertura e pedida a cada vez que ele abre.
- Registros cifrados em disco (AES-256-GCM, com chave protegida por scrypt).
- Código de recuperação exibido na criação da senha, para redefini-la em caso de esquecimento.
- Botão "Bloquear" e opção "Alterar senha".
- Cadastro de várias empresas em sequência ("Salvar e adicionar outra").
- Visão geral das empresas no mês: meta, trabalhado, quanto falta, saldo e total.
- Coluna com a duração do almoço em cada dia, total de almoço no mês e retorno previsto no painel "Hoje".

### Alterado

- Dados gravados sem senha pela versão 2.0.0 são cifrados ao criar a senha, e a cópia antiga sem cifra é removida.
- O CSV exportado inclui a coluna de almoço.
- Não é possível cadastrar duas empresas com o mesmo nome.

## [2.0.0] - 2026-11-12

### Adicionado

- Aplicativo desktop para Windows com instalador, atalhos no menu Iniciar e na área de trabalho.
- Várias empresas, cada uma com meta mensal, jornada diária, almoço padrão e registros próprios.
- Cadastro inicial da empresa e das horas a cumprir por mês na primeira abertura.
- Meta específica para um mês (mês de entrada ou saída da empresa, por exemplo).
- Gravação dos registros em arquivo local do usuário, com escrita atômica e cópia de segurança da versão anterior.
- Licença MIT.

### Alterado

- O backup em JSON passa a incluir todas as empresas. Backups da versão 1 continuam sendo aceitos na importação.
- A release publica o instalador do Windows no lugar do pacote `.zip`.
- `npm start` abre o aplicativo desktop; a versão para navegador passa a ser `npm run web`.

## [1.0.0] - 2026-11-12

### Adicionado

- Registro diário de entrada, saída para o almoço, retorno e saída, com navegação por mês.
- Meta mensal (padrão 152:00), jornada diária (padrão 08:00) e almoço padrão configuráveis.
- Resumo do mês: horas trabalhadas, quanto falta para a meta, saldo (banco) e projeção de fechamento.
- Painel "Hoje" com o horário de saída para cumprir a jornada e o horário ajustado pelo saldo acumulado (sair mais cedo ou mais tarde).
- Média de horas necessária por dia útil restante para fechar a meta.
- Validação dos horários (ordem e preenchimento) com mensagem por dia.
- Tipos de dia: trabalho, feriado/folga e abono/atestado.
- Exportação e importação de backup em JSON e exportação do mês em CSV.
- Testes automatizados das regras de cálculo e workflows de CI e de release no GitHub Actions.
