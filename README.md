# IC Learning Platform — API

API NestJS com Prisma e PostgreSQL. O frontend fica no repositório `IC-learning-platform-front`. O estado da implantação e as decisões pendentes estão no `PLANO-EXECUCAO.md` da pasta OTAVIO.

## Ambiente local

Use Node 22 e npm. Crie `.env` a partir de `.env.example` e preencha as variáveis com valores do ambiente escolhido. Não envie senhas, tokens nem `.env` ao Git.

| Variável | Uso |
| --- | --- |
| `DATABASE_URL` | Conexão da API ao PostgreSQL. No Supabase informado, é o pooler de transações (porta 6543). |
| `DIRECT_URL` | Conexão dos comandos Prisma. No Supabase informado, é o pooler de sessões (porta 5432). |
| `JWT_SECRET` | Assinatura dos tokens de login; precisa ser definido antes de iniciar. |
| `AWS_REGION`, `AWS_BUCKET_NAME`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | Envio de capas, currículos e materiais ao S3. |
| `PORT` | Porta HTTP; padrão local 3000, definida automaticamente pelo Cloud Run. |

```powershell
Copy-Item .env.example .env
npm ci
npm run build
npm run start:dev
```

A API consulta o banco na inicialização. Se `DATABASE_URL` estiver ausente ou inacessível, ela não inicia. Uma resposta HTTP da raiz não substitui o teste de uma rota que consulta o banco, como `GET /curso/all`.

## Banco e migrações

Antes de aplicar migrações, confirme o projeto Supabase de destino, o estado de `_prisma_migrations`, os tipos de usuário e material e a existência de usuários, cursos, progresso, avaliações e tentativas. Se houver dados, obtenha backup e revise as migrações antigas que exigem colunas novas ou removem colunas. A auditoria por arquivo está em `PLANO-EXECUCAO.md` na pasta OTAVIO. A migração `20261122221000_seed_lookup_tables` interrompe em caso de conflito de IDs ou nomes; a `20261124225800_unique_enrollment` interrompe se já houver matrículas duplicadas. Nenhuma delas corrige dados automaticamente.

Com `DIRECT_URL` configurada para o banco confirmado, execute `node scripts/audit-db.mjs` antes de migrar. O script abre uma transação somente para leitura e mostra tabelas, contagens, perfis, tipos de material, duplicatas e migrações pendentes, sem imprimir a URL ou a senha. Em esquemas antigos, `legacyDataMapping` conta progressos sem matrícula correspondente ou com mais de uma matrícula possível, progressos duplicados por usuário e material, avaliações sem módulo ou com mais de um módulo possível e cursos com avaliações repetidas. Um valor `null` significa que o esquema correspondente não foi encontrado, não que a contagem seja zero. Resolva esses casos antes de migrar; o relatório não decide qual vínculo é correto. Guarde o relatório fora do Git se o nome do banco ou a estrutura forem sensíveis. Ele não faz backup nem altera o banco.

A migração `20261125010000_server_assessment_timer` interrompe a execução se houver tentativas de prova abertas. Confira esse total no relatório, combine como concluir ou preservar cada tentativa com o responsável pelo banco e obtenha backup antes de aplicar a migração. Ela acrescenta o prazo e a posição atual da prova e impede duas tentativas abertas do mesmo usuário na mesma avaliação.

Somente depois dessa conferência e da validação em uma base descartável, aplique as pendências no banco escolhido:

```powershell
npx prisma migrate status
npx prisma migrate deploy
```

O cadastro público cria alunos (tipo 3) e professores pendentes (tipo 2). Não existe fluxo público para criar o primeiro administrador (tipo 1). Confirme se a conta administradora já existe e está ativa antes dos testes de aprovação.

## Progresso depois de alterar o conteudo

A consulta da matricula e a area do aluno recalculam o progresso com os materiais
e avaliacoes atuais antes de responder. Adicionar uma atividade pode reduzir um
percentual antes completo. A consulta usa a mesma trava por matricula das conclusoes
e provas, preserva as conclusoes existentes e atualiza o percentual salvo.
O teste integrado cobre a inclusao de nova avaliacao e novo material apos conclusoes.

## Teste integrado em um comando

Apos build e migracoes no banco local, rode `node test/run-local-integration.mjs`.
O comando prepara as contas, abre uma API em porta local temporaria, executa o
percurso HTTP e as protecoes de migracao e encerra essa API mesmo se um teste
falhar. Preserva os outros servidores locais. Cada execucao acrescenta dados
ficticios ao banco escolhido; os arquivos desses testes apontam para a API
temporaria, que para ao final. Use o curso demonstrativo para explorar a interface.

`LOCAL_TEST_OUTPUT_DIR` controla relatorios, logs e arquivos de teste.
`LOCAL_ACCOUNTS_FILE` permite reutilizar as contas locais; no GitHub, o comando
cria contas proprias no diretorio temporario. `LOCAL_TEST_API_URL` permite que o
script de percurso alcance a API temporaria, sempre em `http://127.0.0.1`.

O workflow inicia um PostgreSQL 17 descartavel, aplica as 17 migracoes e chama
essa mesma verificacao. A senha declarada ali pertence apenas ao banco descartavel
do job. A configuracao segue o modelo de [servicos PostgreSQL do GitHub Actions](https://docs.github.com/en/actions/tutorials/use-containerized-services/create-postgresql-service-containers).
A execução no GitHub deve corresponder ao commit enviado; resultados anteriores não validam uma revisão nova.

## Falha e recuperacao de upload

O comando integrado tambem executa `test/local-upload-recovery-check.mjs`.
Ele inicia uma API temporaria com destino local invalido, exige HTTP 503 com
mensagem em portugues e confirma que nenhum material foi criado. Depois inicia
uma API com armazenamento valido e repete o envio: exige um unico registro e
bytes identicos na leitura do arquivo. As duas APIs encerram no finally.
O teste verifica tambem a traducao de erro do cliente S3 com uma falha simulada,
sem conexao AWS. O S3 real ainda exige validacao no ambiente oficial.

## Protecoes das migracoes em desenvolvimento

Com o PostgreSQL local ativo, `node test/local-migration-guards-check.mjs`
verifica cinco conflitos: perfis, tipos de material, matriculas duplicadas,
tentativas abertas e revisoes ativas duplicadas. Cria tabelas temporarias,
executa os SQLs reais e exige a interrupcao esperada sem alterar as linhas das
fixtures. A transacao e revertida em cada caso; nao testa os dados do professor.
Relatorio `migration-guards.json` em `LOCAL_TEST_OUTPUT_DIR` ou na pasta
`otavio-integration` dos temporarios.

## Verificações e entrega

### Desenvolvimento com banco e arquivos locais

Use um PostgreSQL separado para testes. O modo `STORAGE_DRIVER=local` exige
`NODE_ENV=development`, `LOCAL_UPLOAD_DIR` e `LOCAL_UPLOAD_URL` com host
`http://127.0.0.1`. Nesse modo a API escuta somente em `127.0.0.1` e publica os
arquivos de teste em `/local-files`. Use apenas dados fictícios: quem usa esse
computador pode abrir as URLs locais. O padrão continua sendo S3.

Depois de aplicar as migrações em um banco local vazio chamado `otavio_dev`,
defina `LOCAL_ACCOUNTS_FILE` fora do repositório e rode `node scripts/seed-local.mjs`.
O script só aceita o banco `otavio_dev` em `127.0.0.1` e modo development. Cria
administrador, professor e aluno com senhas aleatórias salvas no arquivo indicado;
uma nova execução preserva as contas existentes.

Com API e PostgreSQL locais ativos, `node test/local-flow-check.mjs` testa login,
cadastro e aprovação de professor, proposta e aprovação de curso, uploads locais,
matrícula, conclusões simultâneas e prova com retomada e resultado. Cria registros
fictícios novos a cada execução. Não execute esse teste contra produção. O teste
salva o relatorio em `LOCAL_TEST_OUTPUT_DIR` ou, sem essa variavel, na pasta
`otavio-integration` dos temporarios. Na instalacao deste computador, os relatorios
ficam em `D:/OTAVIO-local/logs`. Ele valida armazenamento local, nao S3.
O percurso ampliado verifica concorrencia de inicio, respostas, finalizacao e
revisoes; prazo vencido, limite de tres tentativas e quarta autorizada; e progresso
com nova conclusao de material simultanea a finalizacao e recalculo. Para o caso
de prazo vencido, move apenas o prazo da tentativa ficticia no PostgreSQL para
o passado. Nao altera o relogio do sistema nem dados de outros ambientes.

```powershell
npm run build
npx tsc -p tsconfig.build.json --noEmit
node test/security-check.mjs
node test/assessment-timer-check.mjs
node test/progress-concurrency-check.mjs
node test/http-contract-check.mjs
```

Os scripts verificam regras pontuais sem banco. O teste de progresso simula a fila de uma trava por matrícula e intercala conclusões de material, recálculo e finalização de prova. Ele não comprova a execução da trava SQL. O teste HTTP inicia o AppModule real em uma porta local temporária, conserva JWT, guards, rotas e validação, substitui apenas o Prisma por consultas previstas e bloqueia envios ao S3. Ele verifica acesso sem token, permissões vindas do banco, usuário inativo, token vencido, IDs inválidos, cadastro com campo indevido, proposta sem arquivos e multipart sem conteúdo; não testa login por senha, persistência, migrações ou upload real.

Repita a concorrência com PostgreSQL antes de publicar e valide os uploads com S3. Prepare uma branch, revise o diff e envie ao GitHub. O professor publica a revisão aprovada no Cloud Run e informa a URL e a revisão implantada. Verifique `GET /curso/all` como JSON e percorra os fluxos de cadastro, aprovação, curso, matrícula, material e avaliação antes de considerar a entrega concluída.


## Proposta, preparação e publicação

POST /curso/register recebe JSON com cur_titulo (nome provisório, até 200 caracteres),
cur_carga_horaria (horas totais, 0,25 a 10000, até duas casas decimais) e
cur_modulos_propostos (1 a 50 objetos {resumo}, até 1000 caracteres cada).
A quantidade sugerida deriva da lista; a descrição pública reúne seus resumos.
A API rejeita arquivos e campos extras. A proposta nasce PENDENTE e não publicada;
a lista sugerida não cria módulos reais antes da aprovação.

A migração aditiva 20261212010000_proposal_outline acrescenta os campos opcionais
cur_carga_horaria e cur_modulos_propostos, sem inventar valores para cursos antigos.
Propostas antigas continuam visíveis pelo resumo original. Novas propostas exigem
o planejamento textual; capa e materiais continuam para depois da aprovação.
PATCH /curso/:id/publicar exige aprovação, capa e ao menos um material em um módulo.
Identificar banco oficial e obter backup antes de migrar; não executar reset.

## Banco de questões e revisão dos materiais

ava_questoes_por_tentativa define o tamanho da prova (1 a 100, padrão 5). O banco
novo precisa de pelo menos o dobro dessa quantidade e no máximo 400 questões,
sem enunciados repetidos após normalização. Padrão da interface: 10 questões/5 por prova.

Primeira e segunda tentativas usam conjuntos disjuntos, sorteados pelo servidor.
Após duas reprovações, o aluno precisa concluir novamente todos os materiais do
módulo para liberar a terceira tentativa automaticamente, sem solicitar autorização.
A terceira sorteia o banco completo, podendo reutilizar questões das anteriores.
A quarta conserva a autorização do professor e usa o banco completo. Não há quinta.

A segunda reprovação remove somente as conclusões de materiais daquele módulo.
O servidor exige datas de conclusão posteriores ou iguais ao fim da segunda prova;
conclusões antigas, de outro aluno ou de outro módulo não liberam a tentativa.
Uma nova conclusão atualiza a data da linha única de progresso. A plataforma registra
conclusão e progresso do player; isso não comprova atenção ou impede o aluno de avançar
manualmente o vídeo. Não há vigilância de leitura ou de reprodução nesta entrega.

Travas por avaliação/aluno e matrícula protegem inícios e conclusões concorrentes.
Retomadas reutilizam tentativa e seleção persistidas, sem novo sorteio. Histórico,
notas e prazo no servidor permanecem. Banco legado sem questões suficientes para
as duas primeiras provas retorna erro sem apagar dados; não há editor de ampliação.

O runner com PostgreSQL real verifica proposta detalhada, validação, análise,
preparação/publicação, duas provas disjuntas de cinco, terceira bloqueada por leitura
incompleta/antiga, liberação sem professor, retomada, concorrência, quarta autorizada
e limite de tentativas. Relatório: proposal-question-bank.json.

A auditoria de leitura retorna questionBanks, com tamanho, quantidade por prova,
fullAttemptsAvailable (conjuntos disjuntos possíveis) e meetsTwoAttemptsMinimum.
studentAssessmentPairsLackingNextSet conta pares aluno/avaliação sem conjunto suficiente,
excluindo tentativas abertas e quem já concluiu quatro. Antes da terceira, considera
questões inéditas; a partir dela, o banco completo. Não mede revisão de materiais
nem autorização. Campos ausentes produzem null. Em esquema anterior à configuração,
estima o tamanho por prova que a migração de 05/12 preserva, até cinco questões.
A auditoria usa snapshot somente de leitura; testes usam tabelas temporárias e rollback.
