# LGPD no Ceifeiro: diagnóstico e pendências

Revisão de dezembro de 2026, feita a partir do código e do schema do banco.
É um levantamento técnico, não um parecer jurídico. Antes de publicar textos ou mudar
bases legais, valide os pontos marcados com **⚖** com um advogado especializado em proteção de dados.

## 1. Papéis

- **A igreja é a controladora** dos dados dos membros, visitantes e contribuições. É ela quem decide
  cadastrar, para quê e por quanto tempo.
- **O Ceifeiro é operador:** trata os dados em nome da igreja. O usuário (pastor, ceifeiro) é titular
  apenas dos próprios dados de conta.
- **Suboperadores:**
  - hospedagem da VPS;
  - Cloudflare R2 ou Backblaze B2, para os backups criptografados (provável transferência
    internacional, art. 33);
  - o provedor de e-mail (Gmail ou SMTP);
  - Asaas, para a assinatura (dados do responsável pela igreja);
  - WhatsApp/Meta, quando o pastor envia um recibo ou informe pelo próprio celular.

## 2. Dados pessoais tratados

| Onde | Dados | Observação |
|---|---|---|
| `user` | nome, e-mail, nascimento, cargo, senha (hash) | conta de quem usa o sistema |
| `membro` | nome, celular, nascimento, novo convertido, departamento, vínculo (membro ou congregado), batismo, cargo ministerial, consagração e situação no rol | **sensível**: revela convicção religiosa (art. 5º, II) |
| `visitante` | nome, celular, se é cristão, igreja e ministério de origem, data da visita, quem convidou, etapa do acompanhamento | **sensível** (`cristao`, `congregacao`) |
| `visitante_contato` | tipo do contato, anotação livre, data e quem registrou | anotação pode conter dado pessoal; apagada junto com o visitante |
| `financas` | valor, data, categoria, contribuinte | dízimo e oferta ligados a um membro: dado financeiro ligado a dado religioso |
| `informe_envio` | quando o informe foi enviado e o total enviado | |
| `carta` | tipo, igreja de destino, observação, validade e quem assinou | **sensível** (vínculo com a igreja); apagada junto com o membro |
| `escala`, `escala_item` | culto, data, função de cada membro, confirmação e motivo do pedido de troca | motivo é texto livre do ceifeiro; linhas apagadas junto com o membro |
| `visita`, `visita_participante` | visita de um departamento a outra igreja da rede: data, ocasião, líder, transporte, recado entre pastores e quem do departamento vai | a igreja que recebe vê o nome do líder e só a quantidade de confirmados, nunca a lista; participantes apagados junto com o membro, e o líder fica em branco |
| `membro_acesso` | celular de login, senha (hash), hinário preferido, se quer avisos, aceite dos termos, último acesso | conta do membro no app; apagada junto com o membro |
| `app_convite` | código de 6 caracteres, validade, tentativas e quem convidou | vale 7 dias; 3 erros de nascimento bloqueiam |
| `app_pedido` | nome, nascimento, celular e vínculo (membro, congregado, visitante) de quem pede acesso sem convite, e a resposta da secretaria | apagado depois de `RETENCAO_PEDIDOS_DIAS` (90) |
| `membro_favorito`, `membro_recente`, `membro_playlist`, `membro_playlist_hino` | hinos que o membro guardou ou abriu | só o próprio membro vê; recentes ficam nos últimos 30 |
| `grupo_evento`, `grupo_presenca`, `grupo_hino` | ensaios e apresentações do grupo de louvor, quem vai, estrutura e cifra | presença apagada junto com o membro |
| `app_notificacao` | avisos do app para o membro | apagados depois de `RETENCAO_NOTIFICACOES_MESES` (6) |
| `informe_pedido` | ano do informe que o membro pediu pelo app | |
| `bug_reports` | texto livre | pode conter dado pessoal digitado pelo usuário |
| Arquivos gerados | PDFs (recibo, informe, carta, carteirinha, relatório) e planilhas (.xlsx) | saem do sistema para o computador do usuário |

O único cookie é o de sessão (`ceifeiro_session`), que é essencial. Não há rastreadores nem analytics.

## 3. O que já está bom

- **Senhas e códigos:** senhas guardadas com hash; códigos de recuperação e de convite guardados só como hash/HMAC.
- **Acesso:** o acesso é separado por igreja no gate (`security.js`), com testes de igreja A/B.
  O financeiro (valores, recibos e informes) é só para pastores.
- **Backups:** criptografados antes de sair da VPS, com prazo de retenção definido (7 dias na VPS, 60 fora).
- **Exclusão de conta:** a exclusão da própria conta existe em Configurações.
- **Minimização:** sem foto (decisão por causa da LGPD), sem CPF e sem endereço do membro.

## 4. Brechas corrigidas nesta revisão

1. **Exclusão de membro falhava.** Se ele tinha convidado um visitante, a FK `visitante.id_membro`
   (sem ação no delete) travava o DELETE e a tela mostrava "Erro interno". Isso impedia atender ao
   direito de exclusão. Agora o vínculo do visitante é desfeito e o membro é apagado na mesma
   transação. Os lançamentos ficam sem contribuinte e os envios de informe somem junto.
2. **Logs com dados pessoais.** Os erros do MySQL carregam o SQL com os valores (nomes, telefones,
   e-mails), e `ER_DUP_ENTRY` repete o valor duplicado. Vários controllers fazem `console.error(error)`.
   A conexão (`repository/connection.js`) agora tira o SQL do erro e mascara as mensagens que repetem valores.
3. **Informe "Enviado" com valor velho.** Se um lançamento do ano fosse editado depois do envio, o
   informe continuava "Enviado". Agora o total enviado fica guardado: se mudar, aparece
   "Alterado após envio" e o informe volta para a fila de envio.
4. **Ano corrente pelo relógio UTC.** A API liberava o envio do ano em andamento às 21h de 31/12.
   Agora a API e a tela usam o calendário de Brasília.

## 5. Implementado em dezembro de 2026

Migration `016_lgpd.sql`.

1. **Consentimento (art. 11, I).** `membro` e `visitante` ganharam `consentimento_em` e
   `consentimento_forma` (`assinado`, `verbal`, `online`; `importacao` quando veio de planilha).
   - Cadastro novo de membro e de visitante exige a forma e a data (API recusa sem).
   - Na edição, sem escolher a forma, o registro atual fica. Cadastros antigos aparecem como
     "Sem registro" no detalhe do membro, para a igreja completar.
   - Importação: o pastor marca que a igreja tem o consentimento de todos da planilha (e dos
     responsáveis pelos menores). A API recusa sem a declaração e grava `importacao` com a data.
2. **Menores de 12 anos (art. 14).** Campo `membro.responsavel`. Com consentimento e idade abaixo
   de 12 anos (calendário de Brasília), o responsável é obrigatório na tela e na API.
3. **Termos.** `Termos.tsx` reescrito: papéis (igreja controladora, Ceifeiro operador), dados e
   finalidades com base legal, fornecedores (sem nomear hospedagem e e-mail, que podem mudar),
   transferência internacional dos backups, prazos, segurança, direitos e um **contrato de
   tratamento de dados** (seção 7).
   - Cadastro da igreja manda `termos_versao`; a API recusa sem e grava `igreja.termos_versao` e
     `termos_aceitos_em` (UTC). Filiais herdam o aceite da matriz.
   - Contato do encarregado: `NEXT_PUBLIC_CONTATO_PRIVACIDADE` no build do front (vazio aponta para
     "Reportar problema").
   - Ao mudar o texto, subir `TERMOS_VERSAO`.
4. **Acesso e portabilidade (art. 18).** `GET /membro/:id/dados` (só pastor, só a própria igreja)
   devolve cadastro, contribuições, visitantes convidados, informes enviados, cartas, escalas, visitas e
   o uso do app (conta sem a senha, favoritos, vistos, playlists e presenças). No detalhe do membro,
   "Exportar dados do membro (.xlsx)" gera uma planilha com uma aba para cada parte.
   - Visitante pode ser excluído (`DELETE /visitante/:id`, lixeira na lista de visitantes).
   - **Todos os dados da igreja** (seção 7 dos termos): Configurações > Exportar dados, só para pastor.
     `POST /exportacao` pede a senha de novo (10 tentativas por hora), usa só a igreja da sessão e
     funciona com a assinatura vencida. A planilha tem uma aba para cada parte. A matriz não recebe os
     dados das filiais: cada pastor exporta os da sua igreja. Ficam de fora senhas, códigos de acesso e o
     uso pessoal do app (favoritos, playlists). Tabela nova precisa entrar em `exportacaoServices.js` ou
     na lista de exceções de `test/exportacao.test.js`.
5. **WhatsApp.** Recibo e informe (envio de um) mostram o número e pedem confirmação antes de abrir a
   conversa. O envio em lote já mostrava o número de cada pessoa antes de abrir.
6. **Retenção.** Tarefa diária na API (`retencaoServices.js`), 5 min depois de subir e a cada 24 h:
   - visitantes com visita há mais de `RETENCAO_VISITANTES_MESES` (24);
   - relatos de problema há mais de `RETENCAO_BUGS_MESES` (12);
   - registro de atividades há mais de `RETENCAO_AUDITORIA_MESES` (24);
   - escalas de cultos e visitas entre igrejas que já passaram há mais de `RETENCAO_ESCALAS_MESES` (12);
   - pedidos de acesso ao app e convites usados ou vencidos há mais de `RETENCAO_PEDIDOS_DIAS` (90 dias);
   - avisos do app há mais de `RETENCAO_NOTIFICACOES_MESES` (6).
   `0` desliga. Os termos avisam que o que foi apagado some dos backups em até 60 dias.
7. **Registro de atividades (art. 37).** Tabela `auditoria`, sem dado pessoal no texto (o alvo vai
   pelo id). Registra: exportar dados da igreja e de membro, excluir membro e visitante, importar membros,
   gerar recibo, gerar credencial de obreiro, enviar informe, baixar informes em PDF e exportar os relatórios (estes últimos são
   feitos no navegador, que avisa via `POST /auditoria`, aceito só para essas ações).
   Pastores veem em Configurações › Registro de atividades.
8. **Plano de incidente (art. 48).** `docs/INCIDENTES.md`.
9. **Número do recibo.** Sequência por igreja e ano (`2026/0003` = terceiro lançamento da igreja em
   2026), em vez do id global. O número é calculado na hora: se um lançamento anterior do mesmo ano
   for excluído, os recibos seguintes mudam de número. Se precisar de número fixo, gravar a sequência
   no lançamento.
10. **Aviso na exclusão do membro.** A confirmação diz que as contribuições ficam sem o nome e que
    descrições digitadas à mão não mudam.

11. **Matriz e filiais.** Cada igreja cuida das suas pessoas. A matriz vê o cadastro da filial, o nome do
    pastor e os totais de membros, ceifeiros e departamentos (`GET /igreja/filiais`), sem lista de
    pessoas. Só move para uma filial quem é da própria matriz.
12. **Relatório da rede.** `GET /rede/relatorio/:de/:ate`, só para o Pastor Matriz. Soma por igreja:
    pessoas por faixa de idade, visitantes por etapa, entradas e saídas por mês e por categoria, e
    atividades. Decisão de 29/12/2026: a matriz vê os totais do financeiro das filiais, nunca
    lançamento, descrição ou nome. A API não envia esses dados (`test/rede.test.js` confere), os termos
    explicam e o pastor da filial lê o aviso na tela Relatório financeiro. Exportar fica no registro de
    atividades da matriz.

### App do membro (migration `022_app_membro.sql`)

- **Entrada.** Por convite da secretaria (código de 6 caracteres por WhatsApp ou QR, 7 dias) e
  confirmação do nascimento (3 tentativas). Sem convite, a pessoa pede acesso; o pedido só vira
  conta quando bate com um cadastro e a secretaria aprova.
- **Termos.** Criar o acesso e pedir acesso exigem o aceite (`membro_acesso.termos_em`).
- **Sessão separada.** Cookie `ceifeiro_app` (30 dias), que só abre `/app`. Mudar o celular no cadastro,
  sair ou ganhar novo convite derruba as sessões antigas.
- **Minimização.** O membro vê só os próprios dados. A lista do grupo mostra só nomes. O informe
  no app abre só o do próprio membro e só depois que a tesouraria registrou o envio.
- **Letra dos hinos.** Vem do projeto Adoração; só aparece quando o hino está em `hino_liberacao`
  (domínio público ou licença). Fora disso, o app mostra só número, título e estrutura.
- **Acesso e portabilidade.** A exportação de dados do membro inclui a conta do app (sem a senha),
  favoritos, playlists, presenças e pedidos de informe.
- **Registro de atividades.** Convidar, convidar em lote, aprovar, recusar e tirar acesso.

## 6. Ainda pendente (decisão sua)

- **⚖ Hinos sem liberação.** Nenhum hino vem marcado como liberado. Marcar em `hino_liberacao` só
  os que forem de domínio público ou cobertos por licença da igreja.

- **⚖ Revisão jurídica** dos termos, do contrato de tratamento (seção 7 dos termos) e do plano de
  incidente. Preencher contatos em `docs/INCIDENTES.md` e definir o encarregado.
- **⚖ Aviso de privacidade para membros.** Modelo de texto que a igreja entrega ou lê ao colher o
  consentimento (ficha de cadastro). Ainda não existe.
- **Quem vê o quê (art. 6º, III).** Ceifeiros (não pastores) seguem vendo celular e nascimento de
  todos os membros e visitantes. Mantido como está: aniversariantes e visitantes dependem disso.
  Restringir é decisão de produto.
- **Quem saiu do rol.** Transferido, desligado e falecido (migration `026`) ficam guardados: saem das
  listas, dos totais, do departamento e do app, mas o cadastro continua até a igreja excluir. Falta
  decidir por quanto tempo guardar.
- **Membro movido para outra igreja** (Movimentação). O envio do informe pela igreja antiga é
  recusado, porque o gate confere a igreja atual. Decidir se a igreja antiga ainda pode enviar.
- **Usuários antigos.** Igrejas cadastradas antes da 016 ficam com `termos_versao` vazio. Pedir o
  aceite no próximo login é uma melhoria futura.

## 7. Arquivos gerados

PDFs e planilhas saem do controle do sistema assim que são baixados. Vale orientar no aviso à igreja:
- guardar em pasta com acesso restrito;
- não encaminhar o "Baixar todos" (todos os informes num PDF só) para grupos;
- apagar quando não forem mais necessários.
