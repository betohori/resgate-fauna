# Aplicativo de Resgate de Fauna – Mina Saivá
Protótipo · versão 0.8.0 · 04/12/2026

## O que já funciona

- **Funciona sem internet.** O app é instalado na tela inicial do celular (Android ou iPhone) e depois abre e grava sem sinal. O GPS do celular funciona sem internet.
- **Cadastros:** equipe, espécies e áreas.
  - **Equipe:** nome completo, perfil, CRBio/CRMV, validade do CTF e da ART, inclusão na Autorização Ambiental.
  - **Espécies:** importadas de um CSV, com status nacional, estadual e IUCN.
  - **Áreas:** polígonos importados de KML ou KMZ do Google Earth.
- **Registro do animal:** captura, destino (soltura, óbito, eutanásia, encaminhamento ou atendimento no CETAS), material de coleção, marcação e fotos.
- **Regras do item 4 do documento de requisitos:**

| Situação | O que o app faz |
| --- | --- |
| Sem coordenada, espécie, coletor, método, fitofisionomia, condição, sexo, faixa etária ou marcação | Bloqueia. "Não avaliado" é uma opção explícita. |
| Microchip ou anilha sem número | Bloqueia. |
| Data no futuro, ou destino/soltura antes da captura | Bloqueia. |
| Tombo de coleção com destino que não é óbito nem eutanásia | Bloqueia. |
| Eutanásia sem método, motivo ou veterinário | Bloqueia. |
| Coletor ou responsável com ART ou CTF vencido, ou fora da AA | Bloqueia. Alerta 30 dias antes do vencimento. |
| Captura fora do polígono da frente; soltura fora da área de soltura | Aviso com justificativa obrigatória. |
| Soltura a menos de 30 m de outra da mesma espécie | Aviso com justificativa, mostrando quais IDs e a distância. |
| GPS com precisão ruim; lançamento atrasado | Aviso com justificativa. |
| Correção de dado já lançado | Exige motivo. Fica no histórico: quem, quando, de → para. |
| Registro errado | Não pode ser apagado, só anulado (pelo coordenador), com motivo. |

- **Código individual por animal**, gerado no celular e sem sinal: `SIGLA-DDMMAA-NN`.
  - **Composição:** sigla de quem lança, data da captura e sequência do dia. Exemplo: `PA-011226-01`.
  - **Etiqueta:** o código aparece grande ao salvar, para ir para a etiqueta do saco ou da caixa.
  - **Sigla:** cada pessoa da equipe tem uma sigla única, de 2 ou 3 letras, cadastrada pelo coordenador técnico.
- **Nº de campo da planilha do IAT** (ID 212, ID 213…), contínuo e sem lacunas.
  - **Quem atribui:** o coordenador técnico, em Ajustes › Dados, depois de consolidar os pacotes.
  - **Ordem:** a de captura. O número nunca muda depois de dado.
  - **Uso dos dois:** a planilha mostra os dois. O código liga a etiqueta de campo ao ID oficial.
- **Planilhas exportadas** em CSV, que abre no Excel:
  - **Padrão IAT (aba VERTEBRADOS):** as mesmas 26 colunas da "DADOS BRUTOS PADRÃO IAT.xlsx", mais a coluna do código individual.
  - **Padrão IAT (aba Coleção).**
  - **Planilha completa de conferência:** com destino, justificativas e lançador.
- **Biometria por grupo:** a pergunta "Biometria realizada?" é obrigatória.
  - **Se "Sim":** aparecem as medidas do grupo da espécie, e as marcadas com * são obrigatórias. Padrão:
    - Anfíbios: massa e CRC;
    - Répteis: massa, CRC, cauda e cauda autotomizada (s/n);
    - Aves: massa, asa, cauda, tarso e cúlmen;
    - Mamíferos: massa, cabeça-corpo, cauda, pé, orelha e antebraço.
  - **Se "Não":** exige a justificativa (porte reduzido, estresse, soltura imediata conforme o Plano, estado grave ou outra, descrita).
  - **Aviso:** animal que vai ao CETAS, a óbito ou a eutanásia sem biometria gera aviso.
  - **Personalização:** o coordenador técnico ajusta as medidas em Ajustes › Listas e limites.
  - **Planilha de conferência:** sai com uma coluna por medida.
- **Frente de supressão automática:** ao ler o GPS ou digitar o ponto de captura, o app escolhe sozinho a frente em cujo polígono o ponto cai (polígonos do KMZ, em Ajustes › Áreas). Dá para trocar à mão.
  - Se o ponto estiver fora de todas as frentes, o app sugere a mais próxima, mostra a distância e pede justificativa ao salvar.
  - Se o ponto cair em duas frentes sobrepostas, o app avisa para conferir.
- **Fitofisionomia automática:** em Ajustes › Áreas, importe o mapa de vegetação (KML/KMZ) com o tipo **"Fitofisionomia"**.
  - O app pergunta de qual campo vem a classe. Isso serve para mapas convertidos de shapefile, em que a classe fica num atributo.
  - As classes encontradas entram na lista de fitofisionomias.
  - Ao ler o ponto de captura, a fitofisionomia é preenchida pelo polígono em que o ponto cai, e dá para trocar à mão.
  - **Mapa em shapefile:** abra no Google Earth Pro ou no QGIS e salve como KMZ. O DOC 05 - ARQUIVOS VETORIAIS.zip deve ter o mapa do estudo.
- **Fotos georreferenciadas:** cada foto sai do app com a coordenada, a data/hora e a descrição (código + espécie) gravadas dentro do arquivo (EXIF). Ela abre no lugar certo no Google Earth, no QGIS e no OneDrive. A posição vem, nesta ordem:
  1. da própria foto, quando o celular manteve o GPS no arquivo;
  2. do GPS do celular no momento da foto (botão Câmera);
  3. do ponto da captura, quando não há outra. Nesse caso a descrição da foto avisa.
- **Soltura por outra pessoa, em outro celular** (tela inicial › 🕊 Registrar soltura):
  - **Como registrar:** quem solta digita o código da etiqueta (ex.: PA-011226-01) ou o ID e confere a espécie. Lê o GPS (a área de soltura é escolhida pelo polígono), escolhe o responsável, tira fotos e salva no próprio celular.
  - **Junção com a captura:** na consolidação, a soltura se junta sozinha ao registro de quem capturou, sem conflito e sem apagar nada da captura. O registro mostra quem registrou a soltura e em qual aparelho.
  - **O que o coordenador vê:**
    - "Solturas aguardando a captura", quando a soltura chega antes da captura;
    - "Espécie diferente entre captura e soltura", quando quem soltou registrou outra espécie.
  - **No celular de quem capturou:** o animal sai da lista "sem destino" quando o coordenador publica os cadastros com as solturas da equipe.
- **Mapa de solturas com zoom:** pinça com dois dedos, roda do mouse ou botões ＋/−, arrastar para mover, ⤢ para ver tudo e ◎ para centralizar em você. Ao aproximar, os pontos mostram o ID. Tocando num ponto, aparecem ID, data e distância.
- **Solturas por espécie** (tela inicial › 🗺 Solturas), para consulta em campo sem sinal:
  - **Lista:** todas as solturas conhecidas da espécie, cada uma com data, distância e direção a partir de onde você está (ex.: "22 m para SE").
  - **Mapa simples, sem internet:** área de soltura, pontos das solturas, círculo do raio mínimo em volta de cada ponto e a sua posição.
  - **"Posso soltar aqui?":** com o GPS lido, diz se você está dentro da área de soltura e se há solturas da mesma espécie a menos do espaçamento mínimo.
  - **No formulário de soltura**, o botão "🗺 Mapa das solturas desta espécie" mostra o mesmo.
  - **O que entra na lista:** as 175 solturas da Etapa 1 (da planilha do IAT), as solturas lançadas no próprio celular e as da equipe. As da equipe chegam junto com os cadastros que o coordenador técnico publica (Envio › Publicar cadastros) ou exporta (Ajustes › Dados › Exportar cadastros). Por isso é bom publicar os cadastros depois de cada consolidação.
  - **"Abrir no mapa":** leva ao Google Maps. Sem sinal, funciona se a região tiver sido baixada antes nos Mapas off-line do Google Maps.
- **Valores lembrados:** a campanha/fase, a frente, a metodologia e a fitofisionomia do último lançamento vêm preenchidas no próximo.

## Ficha clínica veterinária (versão 0.5)

A ficha segue o modelo "Ficha de Atendimento Médico-Veterinário – Mina Saivá" e funciona sem sinal, no celular ou no computador. Cada regra abaixo responde a um ponto da REVISAO_SETOR_VETERINARIA.

- **Dentro do registro do animal:** a ficha **herda** o ID, o código, a espécie, as datas, as coordenadas, quem fez o resgate, a idade, o sexo e a biometria. Nada é redigitado. Ela vai no mesmo histórico e no mesmo envio ao OneDrive.
- **Quem abre e quem assina:** só o veterinário abre. Só um veterinário com CRMV, CTF, ART e AA em dia **assina**. A assinatura eletrônica registra nome, CRMV, data e hora. Depois de assinada, qualquer correção exige motivo.
- **Prescrição estruturada:** fármaco, concentração (mg/mL), **dose em mg/kg**, via e frequência. O app calcula o volume com a massa da biometria ou com um peso estimado. A lista de fármacos vem do Plano de Resgate, com as concentrações convertidas de % (1% = 10 mg/mL); confira e complete em Ajustes › Listas e limites.
- **Eutanásia:**
  - registra o protocolo completo, o motivo e como o óbito foi confirmado;
  - cloreto de potássio sem "plano anestésico geral confirmado" **bloqueia** a ficha (Res. CFMV nº 1.000/2012);
  - eutanásia de animal registrado como saudável gera aviso com justificativa e deixa a ficha marcada para revisão da coordenação (caso do ID109).
- **Desfecho:** a condição final (Recuperado, Saudável, Óbito (descarte) ou Óbito (colecionamento)) **atualiza o destino do animal**: óbito, eutanásia e coleção. Ficha "Saudável" com animal em óbito é bloqueada.
- **Óbito:** exige data, causa e a resposta "o óbito tem relação com a contenção ou o manejo?".
- **Outras regras:**
  - evolução diária;
  - aviso quando a anamnese, o diagnóstico ou o tratamento forem idênticos aos de outra ficha;
  - aviso quando a ficha é assinada mais de 2 dias depois do atendimento.
- **Numeração:** o número FC é dado pelo coordenador técnico em Ajustes › Dados, em ordem de atendimento, a partir de FC77.
- **Saídas:**
  - "Imprimir / salvar em PDF" gera a ficha no modelo atual;
  - o "Índice das fichas clínicas" (CSV) segue o formato do Anexo da revisão.
- **Telas iniciais:** os veterinários e a coordenação veem os animais sem ficha e as fichas não assinadas.
- **Consolidar:** o veterinário também pode consolidar os pacotes da equipe para ver os animais lançados nos celulares de campo.

## Convites: o coordenador técnico decide quem usa cada aparelho e em que modo (versão 0.7)

- **Aparelho novo:** abre bloqueado, na tela "Aparelho ainda não liberado". A pessoa não escolhe o próprio nome.
- **Gerar convites:** em **Ajustes › Equipe › Gerar convites**, o coordenador técnico escolhe as pessoas e o modo (**teste** ou **uso real**). O app gera um arquivo por pessoa, para mandar por WhatsApp, e-mail ou cabo.
- **Dois formatos de convite:**
  - **Texto para colar** (padrão, mais fácil no celular): você manda o texto como mensagem no WhatsApp, e a pessoa copia a mensagem inteira e toca em "Colar convite" no app.
  - **Arquivo .json:** a pessoa salva o arquivo e o abre pelo app.
- **O que o convite leva:** a pessoa, o modo e os cadastros atuais (equipe, espécies, áreas, listas e as solturas da equipe).
- **Na equipe:** cada um abre o convite no app. O aparelho fica travado naquela pessoa e naquele modo. A equipe **não** troca de usuário nem de modo: só um novo convite muda.
- **Passar para o uso real:** um convite "uso real" pode apagar automaticamente os dados de teste do aparelho (opção marcada por padrão).
- **PIN do coordenador:** é definido em Ajustes › Aparelho. Com ele, o coordenador entra em qualquer aparelho (opção "Sou o coordenador técnico"). O PIN vai junto nos convites, guardado de forma cifrada.
  - **Limitação:** o PIN impede o uso casual, mas não é uma senha forte. Use 6 a 8 números e não compartilhe.
- **Permissões em Ajustes:**
  - **Equipe, Espécies, Áreas e Listas e limites:** só o coordenador técnico edita.
  - **Importar e exportar cadastros:** só o coordenador técnico.
  - **Importar pacotes de outros aparelhos:** coordenador técnico e veterinários.
  - **Nº de campo e numeração de FC:** só o coordenador técnico.
  - **Exportar planilhas, gerar o arquivo do dia e o backup:** todos.
- **Quem pode participar:** só quem recebe convite. Pessoas desativadas no cadastro ficam bloqueadas quando os cadastros atualizados chegam ao aparelho.

## Modo de teste (versão 0.6)

Serve para treinar a equipe e experimentar o app sem misturar com os registros oficiais. Na equipe, o modo é definido pelo convite. No aparelho do coordenador técnico, também pode ser ligado em **Ajustes › Aparelho › Modo de teste**.

- **Banco separado:** o aparelho passa a usar outro banco de dados.
- **Identificação:** o topo do app fica **laranja** e o título mostra "MODO DE TESTE".
- **Cadastros:** começa com uma cópia dos cadastros reais (equipe, espécies, áreas e listas).
- **OneDrive:** os envios vão para a subpasta **TESTE** da pasta do projeto.
- **Sair:** "Sair do modo de teste" volta aos dados reais, que ficam intactos.
- **Apagar:** "Apagar todos os dados de teste" remove só o banco de teste. É o único lugar do app onde se apaga algo.

## Segurança contra perda de dados

1. Cada "Salvar" grava no celular, na mesma operação, o lançamento e o estado do animal. Nada é sobrescrito: cada alteração é um novo lançamento.
2. O app pede ao sistema "armazenamento permanente". **Sempre abra pelo ícone instalado.** No iPhone, os dados do ícone e os do Safari ficam separados.
3. **Envio automático.** Pegou sinal, envia: o app tenta enviar ao abrir, depois de cada lançamento, quando o celular volta a ter rede e a cada 2 minutos enquanto houver pendências.
   - **O que vai:** um pacote por dia e por celular, mais as fotos.
   - **Confirmação:** o lançamento só é marcado como enviado depois que o OneDrive confirma o tamanho do arquivo. Se cair no meio, nada se perde: ele tenta de novo.
   - **Cabeçalho:** mostra "● N a enviar" ou "✔ tudo enviado".
   - **Limite do celular:** navegadores de celular (Android e iPhone) não deixam um app web rodar fechado em segundo plano. O envio acontece quando o app está aberto ou volta a ser aberto com sinal, por exemplo ao chegar no Wi-Fi do CETAS.
4. **Plano B: arquivo do dia.** Fica na tela inicial quando não há sinal, na aba Envio e em Ajustes › Dados.
   - **Conteúdo:** tudo o que o celular ainda não enviou (lançamentos e fotos), para mandar por WhatsApp, e-mail ou cabo.
   - **No celular:** os dados continuam guardados e seguem para o OneDrive quando houver sinal.
   - **No coordenador:** ele importa o arquivo, e importar duas vezes não duplica nada.
   - **Backup completo:** também existe a opção de backup completo do celular.
5. Cada registro guarda também os nomes da espécie, da equipe e das áreas. O dado continua legível mesmo que um celular esteja com cadastros desatualizados.

## Como colocar no ar

O app precisa de um endereço https fixo para ser instalado nos celulares. A opção gratuita recomendada é o **GitHub Pages**:

1. Crie uma conta em github.com e um repositório (por exemplo `resgate-fauna`).
2. Envie para ele todos os arquivos desta pasta: `index.html`, `app.js`, `sw.js`, `manifest.webmanifest` e os ícones.
3. Em Settings › Pages, escolha a branch `main`. O endereço será algo como `https://SEU-USUARIO.github.io/resgate-fauna/`.
4. Instale nos celulares:
   - **iPhone:** abra o endereço no Safari › Compartilhar › Adicionar à Tela de Início.
   - **Android:** abra no Chrome › menu › Instalar app.
5. No primeiro acesso, escolha a pessoa e, como coordenador técnico, defina o **bloco de IDs** de cada celular (Ajustes › Aparelho). Anote os blocos entregues.

## Ligar ao OneDrive (envio automático)

1. **Pasta:** no seu OneDrive, crie a pasta do projeto, por exemplo `Resgate Saivá`. Compartilhe-a com cada resgatador como **"Pode editar"** e copie o link.
2. **Registro do aplicativo na Microsoft.** Esse registro dá ao app um "ID do aplicativo" (client ID).
   - A Microsoft não permite mais registrar aplicativos só com conta pessoal: é preciso um diretório. Ele pode ser criado de graça junto com uma conta Azure gratuita.
   - Em portal.azure.com › Microsoft Entra ID › Registros de aplicativo › Novo registro:
     - **Tipos de conta:** "Contas em qualquer diretório organizacional e contas Microsoft pessoais".
     - **Plataforma:** "Aplicativo de página única (SPA)". Use como URI de redirecionamento o endereço do GitHub Pages, exatamente como aparece na aba Envio do app.
     - **Permissões delegadas do Microsoft Graph:** `Files.ReadWrite.All`, `User.Read` e `offline_access`.
3. **No app** (aba Envio): cole o link da pasta e o ID do aplicativo, e toque em "Entrar com a conta Microsoft". Cada resgatador entra com a própria conta Microsoft, que pode ser pessoal (outlook.com ou hotmail).
4. **Coordenador:**
   - Envio › "Publicar cadastros": os celulares recebem a versão nova no próximo envio.
   - Envio › "Consolidar pacotes da equipe": junta no aparelho do coordenador os lançamentos de todos. Depois exporte a planilha.

**Pastas criadas no OneDrive:**
- `pacotes/AAAA-MM-DD/`: um JSON por celular por dia.
- `fotos/<código>/`: as fotos de cada animal, enviadas pelos celulares. Depois de dar os Nº de campo, o coordenador usa Envio › "Organizar fotos". As fotos vão para `fotos/ID212 - Espécie/`, como nas pastas da Etapa 1, com o código no nome do arquivo.
- `cadastros.json` e `cadastros_historico/`: os cadastros e as versões anteriores.

> Pontos a confirmar no primeiro teste real, com um iPhone e um Android:
> - o retorno do login Microsoft para o app instalado na tela inicial do iPhone;
> - o acesso à pasta compartilhada por contas pessoais diferentes da sua.
>
> Se o login falhar em algum aparelho, o Plano B (arquivo de backup) continua funcionando.

## O que ajustar com os dados reais

- **Equipe:** apagar os três cadastros "EXEMPLO" e cadastrar a equipe real.
- **Espécies:** o app já vem com as 25 espécies da planilha da Etapa 1 e os status que estão nela, mais 4 da fauna atropelada, estas com o status em branco. Confira a lista. Na planilha encontrei:
  - nomes populares diferentes para a mesma espécie: *Urostrophus grilli* e *U. vautieri* aparecem como "Iguaninha-rajada" e como "Papa-vento-do-rabo-rajado";
  - *Akodon sp.* com status diferentes entre linhas.
  
  No app, a espécie tem um único nome e status, e a planilha herda esses dados.
- **Siglas da equipe:** cadastrar a sigla de cada pessoa (Ajustes › Equipe).
- **Próximo Nº de campo:** começa em ID 212 (Ajustes › Listas e limites). A planilha já tem ID 210 e ID 211 preenchidos. O ID 211 está com a data 02/12/2026, que ainda não chegou.
- **Sazonalidade:** ago–dez estão como "Seca", copiados da planilha. Complete os outros meses.
- **Áreas:** importar os KMZ das frentes de supressão da Etapa 2 e da UA-4-AS.
- **Limites dos avisos** (Ajustes › Listas e limites): hoje estão em 0 m de tolerância fora do polígono e 30 m de espaçamento entre solturas.
- **Sazonalidade por mês:** o padrão são as estações do ano. Troque pelo critério usado no relatório ao IAT.
- **Planilha:** conferir as colunas com o modelo atual da planilha de registros e ajustar a ordem e os nomes.

## Próximas etapas (documento de requisitos, item 9)

- **Etapa 2:** dia de campo (equipe do dia, frentes, fechamento obrigatório) e ficha clínica, com PDFs no modelo atual.
- **Etapa 3:** abelhas (AB), vespas (VEP), ninhos (NIN) e fauna atropelada (MON).
- **Etapa 4:** painel de pendências completo, KMZ e tabelas do relatório.
- **Etapa 5:** importação dos registros 001–209 da Etapa 1, se for decidida.
