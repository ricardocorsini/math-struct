# Formato do documento .mathstruct

O MathStruct lê as versões 1 e 2 do arquivo JSON em UTF-8 e grava a versão 2. Uma região tem uma posição no documento inteiro. As informações que permitem imprimir uma folha no papel escolhido ficam em `print`. Os resultados e os gráficos são recalculados ao abrir.

## Esquema e arquivos de referência

O [JSON Schema Draft 2020-12](../schemas/mathstruct.schema.json) valida a estrutura das duas versões com um único arquivo. É possível baixar o esquema e usá-lo localmente. Todos os `$ref` apontam para definições no próprio arquivo.

| Versão | Campos obrigatórios na raiz | Campos opcionais na raiz |
|---|---|---|
| 1 | `format`, `version`, `title` e `pages`. Cada página exige `id`, `name` e `blocks`. | `documentId`, `indexBase`, `customUnits`, `modelInfo`, `styles` e `numberFormat` são reconhecidos pelo leitor atual quando fornecidos. |
| 2 | `format`, `version`, `title`, `blocks` e `print`. A impressão exige `paper`, `orientation` e `breaks`. Cada quebra exige `id`, `name` e `startY`. | `documentId`, `indexBase`, `customUnits`, `modelInfo`, `styles` e `numberFormat`. Dentro de `print`, `margins` e `report` são opcionais. |

Toda região exige `id`, `kind`, `label`, `x`, `y`, `w` e os campos próprios exigidos por seu tipo. `scratch`, `anchor`, `links` e `decoration` são opcionais. Um `label` vazio é válido. O identificador `format` é sempre `openstruct.mathstruct`. O leitor gera `documentId` quando o campo está ausente e usa base de índice 1 na ausência de `indexBase`.

- A [memória v1 de duas páginas](../tests/fixtures/v1-duas-paginas.mathstruct) contém uma força de 12 kN, sua referência em outra página e uma equação que dá 24 kN. Confira as quebras em 0 e 1123 px e o vínculo `vinculo → forca` ao salvar em v2.
- A [memória de referência v2](../examples/formato/referencia-v2.mathstruct) usa base 0, unidades próprias, vetor, matriz, tabela, séries XY, um vínculo de navegação e uma verificação. Ela inclui impressão em A3 paisagem, uma região em `(2450.25, 3270.75)` e rascunhos incompletos nos modos linear e visual.

O esquema verifica campos, tipos, variantes e limites individuais. O leitor também valida regras que relacionam valores, como IDs únicos de páginas, regiões e colunas no mesmo documento, quebras em ordem estritamente crescente, tabelas retangulares, dimensões da área útil e faixas de formatação relativas ao texto. Em v1, o leitor aplica os limites de posição da página e conta o total de regiões em todas as páginas. IDs de séries são únicos no gráfico e IDs de vínculos de navegação são únicos na região. Os demais testes do leitor incluem caminhos de navegação, calendário das revisões e limites de texto em unidades de código UTF-16. Consulte a gramática e os diagnósticos do MathStruct para avaliar as expressões e validar suas grandezas.

## Leitura e alteração por outro programa

Execute os comandos abaixo no checkout com Node.js e as dependências instaladas por `npm ci`. O consumidor usa JSON e o esquema publicados. Ele apresenta as regiões por ID, as quebras e os alvos de vínculo, e confere a unicidade de IDs, a ordem das quebras e o número de células por linha. Na leitura de v1, cada região mostra `pageId`, o `y` relativo e a posição migrada em `yDocument`.

```sh
node scripts/mathstruct-json.mjs tests/fixtures/v1-duas-paginas.mathstruct
node scripts/mathstruct-json.mjs examples/formato/referencia-v2.mathstruct
node scripts/mathstruct-json.mjs examples/formato/referencia-v2.mathstruct \
  --set-source carga --source 'carga := 8 uFrc' --output carga-revisada.mathstruct
```

Abra a referência v2 e a cópia `carga-revisada.mathstruct` pela opção **Arquivo → Abrir arquivo**. O resultado vinculado passa de 32 kN para 36 kN. A edição localiza a equação pelo ID e grava a fonte linear em um arquivo novo. Retira da equação editada o `sourceFormat` e o `syntax` anteriores. O MathStruct recompõe a árvore a partir da fonte ao salvar, e a cópia do consumidor conserva os demais campos do documento, inclusive os rascunhos.

Conserve propriedades desconhecidas ao editar arquivos externamente. Use `source` como origem das expressões, inclusive vazias ou incompletas. Preserve `sourceFormat: "latex"` junto do texto bruto quando manipular um rascunho visual. O MathStruct identifica separadamente uma versão futura, um ID duplicado, uma coordenada inválida e um JSON truncado. A rejeição deixa a memória aberta disponível, com suas edições.

## Campos da versão 2

| Campo | Significado |
|---|---|
| `format`, `version` | Identificador `openstruct.mathstruct` e inteiro `2` |
| `documentId` | Identifica a memória de origem de uma seleção. Arquivos antigos recebem um ID na abertura, registrado ao salvar. **Salvar como** cria uma memória com ID próprio |
| `title` | Nome da memória, usado no arquivo sugerido e no rodapé |
| `indexBase` | Origem dos índices da memória. Aceita os inteiros `0` e `1`. Arquivos sem o campo usam `1` |
| `customUnits` | Cadastro opcional de até 64 unidades, com `symbol`, `factor` e `reference`. |
| `blocks` | Lista única de regiões do documento |
| `modelInfo` | Ficha opcional da memória derivada de modelo, incluindo autoria, histórico e vista de abertura |
| `styles` | Catálogos opcionais de estilos de parágrafo e de matemática, padrões e fundo da memória |
| `numberFormat` | Preferência opcional para a apresentação numérica dos resultados da memória |
| `block.id`, `kind`, `label` | Identidade estável, tipo e descrição da região |
| `block.anchor`, `block.links` | Nome opcional da âncora e lista de vínculos de navegação da região |
| `block.decoration` | Borda e fundo opcionais da região |
| `block.x`, `block.y`, `block.w` | Coordenadas do canto superior esquerdo e largura em pixels lógicos. A origem `(0, 0)` corresponde ao início da área de conteúdo da primeira folha |
| `print.paper`, `print.orientation` | `A4`, `A3` ou `Letter` (Carta); `portrait` ou `landscape` |
| `print.report` | Identificação opcional com obra (`project`), autor, revisão, rodapé, texto de abertura (`firstHeading`), opções `firstDifferent`, `fileName`, `numbering` e imagem incorporada em `logo`. Os campos de texto aceitam até 180 caracteres. |
| `print.margins` | Opcional: `top`, `right`, `bottom`, `left`, em pixels lógicos; padrão de 56 px em cada lado |
| `print.breaks` | Inícios de página em ordem crescente, incluindo as páginas vazias |
| `break.id`, `break.name`, `break.startY` | ID estável da página, título e coordenada vertical da quebra no documento |

A primeira quebra começa em zero. Cada faixa inclui sua coordenada inicial e vai até a próxima quebra, que já pertence à faixa seguinte. A última acolhe também as regiões mais distantes no documento. As coordenadas aceitam números finitos a partir de zero, inclusive fracionários. A largura mínima é 90 px. Uma região em `(2450.25, 3270.75)` mantém essa posição ao salvar e reabrir.

O cálculo percorre as regiões por `y` crescente, depois por `x` crescente. Em coordenadas idênticas, compara o ID pelas unidades de código UTF-16, sem normalização. A posição na lista JSON, o zoom, os estilos e as configurações de impressão são independentes dessa ordem.

Os parâmetros de uma função recebem seus valores na chamada. Os demais nomes conservam a definição visível na posição da função. Por exemplo, com `a := 2`, `f(x) := a*x` e depois `a := 10`, a expressão `a + f(3)` vale 16. O inspetor permite visitar as duas definições de `a`. Quando uma expressão usa um nome antes da primeira definição, o diagnóstico identifica o símbolo na região do uso e o inspetor permite saltar para a definição posterior.

A região `summary` guarda o ID da equação de origem e mostra seu valor com o formato da origem. Se a origem for removida, ela indica a ausência. Esse tipo é independente de `block.links`.

## Formato dos resultados

Use **Arquivo → Formato dos resultados…** para definir o padrão da memória. No inspetor da equação, abra **Formato do resultado** para escolher **Formato próprio** ou voltar a **Padrão da memória**. O leitor usa `block.numberFormat`, depois o `numberFormat` da raiz e, na ausência de ambos, a apresentação automática em algarismos significativos definida por `block.precision`.

| Campo de `numberFormat` | Valores |
|---|---|
| `notation` | `auto`, `decimal`, `significant`, `scientific`, `engineering` ou `fraction`. A notação de engenharia usa um expoente múltiplo de 3. |
| `digits` | Inteiro de 0 a 12 para `decimal` e de 1 a 12 nas outras notações. Controla casas decimais em `decimal` e algarismos significativos nas demais, quando aplicável. |
| `trailingZeros` | Booleano que mantém zeros finais até a quantidade de dígitos definida. |
| `decimalSeparator` | `comma` ou `point`. |
| `zeroThreshold` | Número finito a partir de zero. Magnitudes abaixo desse limiar aparecem como zero na unidade de saída. |
| `maxDenominator` | Inteiro de 1 a 10.000 para limitar o denominador na notação de fração. |
| `mixedFractions` | Booleano que apresenta uma fração imprópria com parte inteira e parte fracionária. |

O editor, a prévia e o PDF usam a mesma preferência. A fração recebe `≈` quando o limite do denominador exige aproximação. Na área do resultado no inspetor, **Copiar valor exibido** inclui a unidade formatada. **Copiar valor de cálculo** preserva todos os dígitos necessários para recuperar o número na unidade de saída, com ponto decimal e expoente `e` quando necessário. O arquivo guarda as preferências. A precisão de cálculo e as fórmulas dependentes usam os valores do motor.

## Âncoras e vínculos de navegação

Qualquer região pode receber `anchor`, um nome com até 100 caracteres. O alvo de um vínculo interno é o `id` opaco da região, não esse nome nem a posição na folha. Cada região pode ter até 12 itens em `links`, cada um com `id` próprio, `label` e `destination`. Uma região de texto também pode usar `inlineText` para referenciar um trecho único de até 140 caracteres.

| `destination.kind` | Campos |
|---|---|
| `anchor` | `regionId` da região e `hint` opcional com o último nome conhecido. Um destino ausente é mantido para reparo. |
| `file` | `path` relativo à pasta da memória que contém o vínculo, com `/` como separador em qualquer plataforma e extensão `.mathstruct`. |
| `web` | `url` absoluta HTTP ou HTTPS, sem usuário ou senha. |

Duplicar uma seleção com o vínculo e seu alvo gera IDs novos e aponta a cópia para a âncora copiada. Copiar somente o vínculo para outro documento deixa a referência local sem destino para que seja reparada. As rotas e o histórico de retorno não influenciam o cálculo. Versões do editor que não reconhecem esses campos opcionais podem descartá-los ao salvar. [Uso no editor](NAVEGACAO.md)

A **Área livre** exibe as regiões em suas coordenadas contínuas. Rolar, alternar a grade ou mostrar contornos são operações de visualização. Inserir ou mover uma região nessa vista conserva as quebras de impressão. **Limites** sobrepõe a área útil, as margens e as quebras a esse espaço. A vista **Páginas** e o PDF usam a mesma geometria do papel configurado para cada faixa. As regiões além do papel ficam acessíveis na Área livre e pelo navegador de regiões.

A identificação é independente do padrão local do escritório. Todas as páginas reservam espaço para o cabeçalho mais alto, mesmo quando a imagem aparece apenas na primeira. O nome do arquivo mostra o nome de abertura ou salvamento, sem o caminho de diretórios.

## Ficha do modelo

O campo opcional `modelInfo` armazena a origem (`origin.id`, `title`, `kind`, `author`, `revision`), a descrição, as palavras-chave, o texto de hipóteses e referências e o roteiro. O `kind` é `calculation` para um modelo preenchido ou `style` para um modelo de papel e estilos. O histórico usa até 12 registros com `code` distinto, `date` no formato `AAAA-MM-DD`, `author` e `summary`. O último registro é a revisão atual da memória, independente da revisão original indicada em `origin`.

As preferências `view` registram `mode` (`free`, `limits` ou `pages`), `grid` e `outlines`. A propriedade opcional `equationAppearance` aplica às novas equações o mesmo esquema de fonte, tamanho, cor e negrito de uma região de equação. Usar um modelo cria outro `documentId` sem mudar os IDs internos das regiões, colunas e quebras. A ficha é gravada na memória e nas revisões locais. Ela não cria regiões no quadro de cálculo nem altera coordenadas. No relatório completo, ocupa páginas próprias selecionáveis. [Guia dos modelos](MODELOS.md)

## Geometria e quebras de impressão

A descrição compartilhada fica em `src/core/paper.ts` e acompanha cada página de `projectPages`. Os tamanhos em px lógicos são A4: 794 × 1123; A3: 1123 × 1587; Carta: 816 × 1056. Paisagem troca largura e altura. A conversão das margens usa 96 px/pol (96/25,4 px/mm); os valores gravados conservam a precisão em px. Na ausência de `margins`, o leitor mantém o campo ausente e aplica o padrão, sem reescrever os arquivos antigos.

Sem identificação personalizada, o conteúdo começa em `(left, top + 79)` no papel. Sua largura é `largura − left − right` e sua altura é `altura − top − 79 − bottom − 30`. Os 79/30 px reservam o cabeçalho/rodapé existentes. Margens devem ser finitas e não negativas, deixando ao menos 90 px em cada dimensão do conteúdo. O tamanho físico e a orientação também alimentam `@page` na impressão.

Inserir, mover e remover quebras altera somente `print.breaks`, mantendo a lista de regiões intacta, inclusive IDs e vínculos. A origem permanece zero; as demais coordenadas são positivas, distintas e ordenadas. Uma quebra movida pode cruzar outras quebras: seu ID e título a acompanham. Cada gesto gera uma edição do histórico; Esc durante o arraste cancela sem editar. A faixa atribuída a uma página termina na próxima quebra; a projeção da área útil respeita o menor valor entre essa faixa e a altura disponível no papel. Na exportação, cada faixa pode gerar várias linhas e colunas de folhas físicas. A área delimitada, a escala e a seleção de páginas valem para a sessão do documento e não alteram o arquivo.

## Migração de uma memória da v0.1

Na versão 1, cada página guardava sua própria lista `pages[i].blocks` e as coordenadas começavam de novo no corpo de cada folha. Ao abrir um arquivo ou rascunho antigo, o leitor aplica a seguinte transformação em memória.

1. Para a página de índice `i`, a partir de zero, registre uma quebra com `startY = i × 1123`. Copie o ID e o título da página, mesmo quando ela estiver vazia.
2. Copie as regiões para `blocks`. Conserve `id`, `x`, `w`, expressões, unidades, rótulos e alvos dos vínculos. A posição vertical passa a ser `yDocumento = startY + yAntigo`.
3. Para reproduzir a folha antiga, use seu título, selecione as regiões da faixa e desenhe cada uma em `(x, yDocumento − startY)` dentro do corpo. O corpo lógico tem 682 × 902 px e começa a 56 px da esquerda e 135 px do topo de uma folha de 794 × 1123 px. Assim, uma região em `y = 120` na segunda página passa a `y = 1243` no documento e volta a `120` ao ser impressa.

Abrir o arquivo faz apenas a leitura. **Salvar** grava o formato 2 e **Salvar como** permite escolher uma cópia. Os rascunhos automáticos usam IndexedDB, separados do arquivo portátil. Na primeira abertura, rascunhos válidos das chaves antigas de localStorage v1/v2 são importados sem apagar a origem. As revisões são identificadas por `documentId`, data, tamanho e identidade da janela, com gravação e retenção atômicas. O catálogo de recuperação não faz parte do formato `.mathstruct`. [Arquivo de duas páginas usado no teste de migração](../tests/fixtures/v1-duas-paginas.mathstruct)

## Regiões

| Tipo | Campos próprios |
|---|---|
| `equation` | `source`, `unit`, `precision` e `substitution`. Os campos opcionais `product`, `sourceFormat`, `appearance` e `numberFormat` descrevem o produto, o formato de rascunho visual, a apresentação da fórmula e a apresentação do resultado |
| `text` | `text` e `style`, com `body` ou `heading`. Em `text`, LF (U+000A) inicia um parágrafo e U+2028 insere uma quebra manual dentro dele. A quebra visual depende da largura |
| `plot` | `expression`, `variable`, `start`, `end`, `xUnit`, `yUnit` e a lista opcional `series` |
| `table` | `mode`, `target`, `columns` e `rows`. A origem pode ser entrada manual (`input`) ou resultado vinculado (`result`) |
| `image` | `height` e `src`. Aceita PNG, JPEG e WebP incorporados e os croquis internos `sketch:beam` e `sketch:oscillator` |
| `summary` | `target` identifica a equação que fornece o resultado. Um vínculo externo colado em outra memória conserva o ID anterior em `missingTarget` e mantém `target` vazio até a escolha da nova origem |
| `verification` | `operator` é um de `<=`, `<`, `>=`, `>`, `==` e `!=`. Cada lado (`left` e `right`) indica uma expressão (`{ "mode": "expression", "expression": "Sd" }`) ou uma equação anterior (`{ "mode": "result", "target": "id-da-equação" }`) |

Uma verificação não guarda valores calculados, relação nem conclusão. Eles são recalculados a partir das origens ao abrir a memória. Ao colar em outra memória, os alvos das equações copiadas com a verificação são remapeados. Para um alvo externo, `target` fica vazio e `missingTarget` guarda a identificação antiga até que outra origem seja selecionada. Arquivos com a região `verification` requerem uma versão que reconheça esse tipo.

A expressão `source` é a origem editável. Ao salvar uma equação reconhecida, o escritor também inclui `syntax`, com `name`, `parameters` e `expression`. Os nós da expressão representam número (`n`), nome (`symbol`), unidade explícita (`unit`), operação (`op` e `args`) ou chamada (`call` e `args`). Uma região em edição pode ter uma expressão incompleta. O leitor reconstrói a árvore a partir de `source`.

Um `=` final acrescenta `evaluate: true` em `syntax`. A igualdade usa o nó de operação `==`. A atribuição continua identificada por `name` e `parameters`. A apresentação do produto é `dot` por padrão ou `juxtaposed` para omitir o ponto.

Uma definição global é identificada por `::=`, `≡` ou `≔` em `source` e recebe `"scope": "global"` em `syntax`. Definições ordinárias continuam sem esse campo. A ordem e as origens são recalculadas ao abrir o documento, sem alterar a versão do formato.

Uma expressão por trechos usa o nó `{ "cases": [...], "otherwise": ... }` em `syntax.expression`. Cada item de `cases` tem `condition` e `value`, na ordem de avaliação. Os operadores de comparação e os predicados compostos usam `op` e `args`. O ramo escolhido é calculado ao abrir a memória.

Em `syntax.expression`, um vetor usa o nó `{ "vector": [...] }` com os elementos na ordem da fonte. Um acesso usa `{ "collection": ..., "index": ... }`. O índice é avaliado no contexto da memória, conforme `indexBase`. Uma referência a um nome literal como `v_1` continua usando `{ "symbol": "v_1" }`.

Uma matriz usa `{ "matrix": [[...], [...]] }` em `syntax.expression`, com um vetor de células por linha. Um acesso `A[i; j]` grava `i` em `index` e `j` em `column`. Ambos seguem `indexBase`. A atribuição conjunta grava os nomes em `syntax.targets`, em ordem, com `syntax.name` nulo. As células e a atribuição continuam editáveis em `source`.

Intervalos, somatórios e preenchimentos de matriz usam `{ "iteration": "intervalo" | "somatorio" | "matriz", "args": [...] }` em `syntax.expression`. Os argumentos seguem a ordem da fonte linear. A árvore conserva os nomes dos índices e a expressão usada na parcela. Os elementos gerados são calculados ao abrir a memória.

Cada coluna de uma região `table` guarda `id`, `title` e `unit`. O ID é único na memória e começa com `col`, seguido por até 40 letras ASCII ou algarismos. `rows` guarda um retângulo de textos numéricos, um vetor de células por linha. Os textos de até 64 caracteres preservam vírgulas decimais e rascunhos inválidos para correção. A expressão `dados(colForca)` usa `{ "tableColumn": "colForca" }` em `syntax.expression` e entrega um vetor com a unidade da coluna. Em `mode: "result"`, `target` identifica a equação cujos valores aparecem na tabela. Os valores vinculados são recalculados ao abrir a memória.

Cada item de `plot.series` guarda `id`, `name`, `line`, `marker`, `visible` e `source`. A origem `function` usa `expression`, `variable`, `start` e `end`. A origem `vectors` usa as expressões `x` e `y`. Um `x` vazio usa a base dos índices da memória. A origem `columns` usa os identificadores estáveis `xColumn` e `yColumn`. `xUnit` e `yUnit` pertencem à região e são compartilhadas. Os pontos e as lacunas são recalculados ao abrir. Um arquivo sem `series` usa os campos de função da região como uma única curva. [Séries do gráfico XY](GRAMATICA.md#sobrepor-séries-no-gráfico-xy)

Um rascunho linear incompleto guarda a fonte original. Um rascunho visual guarda o LaTeX do MathLive em `source` e traz `sourceFormat: "latex"`. Ambos podem ser reabertos no editor. A árvore é publicada quando a fórmula tem representação. [Gramática da folha](GRAMATICA.md)

## Papéis dos símbolos e apresentação

A fonte preserva as escolhas explícitas `@nome` (unidade) e `$nome` (variável/parâmetro). Uma grandeza literal como `6 m` também fixa a unidade. Na árvore `syntax.expression`, os nós são `{ "unit": "m" }`, `{ "variable": "m" }`, `{ "constant": "pi" }` e `{ "symbol": "m" }` para uma referência automática. A função de um nome automático depende do escopo espacial; os resultados de execução e os IDs consultados são reconstruídos ao abrir. A árvore gravada continua sendo informativa: o leitor a reconstrói de `source`.

Os metadados `\htmlData{ms-role=unit}{...}` e `\htmlData{ms-role=variable}{...}` preservam a escolha na notação visual e em rascunhos LaTeX. Na volta à fonte linear, restituem `@` e `$`. Fonte, peso, cor e tamanho não decidem esses papéis no editor atual. Os nomes usam NFC e as equivalências gregas da [gramática](GRAMATICA.md); IDs de regiões continuam opacos e inalterados.

A propriedade opcional `appearance` de uma equação aceita `font` (`serif` ou `sans-serif`), `size` (10–48 px), `color` (hexadecimal `#RRGGBB`) e `bold` (booleano). Nenhum desses campos renomeia o símbolo ou muda o cálculo. O leitor valida os valores e preserva a ausência dos campos em arquivos anteriores.

## Cadastro de unidades

`customUnits` pode conter, por exemplo, `[{ "symbol": "uFrc", "factor": 2, "reference": "kN" }]`. O leitor valida a estrutura. Ao calcular, cada memória resolve os símbolos, fatores e dimensões separadamente. Referências seguem os mesmos produtos, quocientes e potências das unidades de saída. Entradas com erros semânticos são guardadas para correção e não participam do cálculo. Um símbolo reconhecido num literal como `3 uFrc` é registrado como unidade em `syntax.expression`.

## Exemplo mínimo

```json
{
  "format": "openstruct.mathstruct",
  "version": 2,
  "title": "Ensaio",
  "blocks": [{
    "id": "vao", "kind": "equation", "label": "Vão livre",
    "x": 0, "y": 0, "w": 300, "source": "L := 600 cm",
    "unit": "m", "precision": 4, "substitution": false
  }],
  "print": {
    "paper": "A4",
    "orientation": "portrait",
    "breaks": [{ "id": "p1", "name": "Comprimento", "startY": 0 }]
  }
}
```

O leitor valida os IDs de páginas e regiões no mesmo documento, coordenadas, imagens e quebras de impressão. O limite é 16 MiB, 60 quebras e 650 regiões. Encontrar uma versão futura exibe a versão recebida e orienta a atualizar o MathStruct. A memória aberta continua disponível.

O campo booleano opcional `scratch` pertence a cada região. Quando verdadeiro, o editor a identifica como rascunho e a omite da paginação do relatório. A ausência do campo inclui a região no relatório. O cálculo e a resolução de dependências percorrem todas as regiões.
## Texto formatado e estilos

A região `text` continua guardando o conteúdo em `text` e o fallback em `style` (`body` ou `heading`). Sem `formatting`, um arquivo anterior é exibido com parágrafos ou títulos, sem alteração do texto. A extensão opcional `formatting.version: 1` descreve a formatação sem acrescentar markup ao conteúdo.

- `formatting.paragraphs` lista apenas parágrafos editados. Cada entrada tem `index` começando em zero, `styleId` opcional, `local` para ajustes de aparência e `list` opcional (`bullet` ou `number`).
- `formatting.marks` guarda faixas ordenadas e não sobrepostas, com `start` incluso e `end` exclusivo. Os limites são offsets em UTF-16 no texto com finais de linha normalizados para LF e não podem dividir um par substituto. As chaves opcionais são `bold`, `italic` e `underline`. Um valor `false` suprime a ênfase herdada.
- LF separa parágrafos. U+2028 indica quebra manual dentro de um parágrafo. U+0009 é uma tabulação. A largura e as quebras automáticas não mudam o conteúdo nem seus offsets.

O catálogo `styles` pode ter `paragraphs` e `mathematics` de até 64 itens por categoria, cada um com `id`, `name` e `appearance`. `paragraphDefault` e `mathDefault` referem-se aos estilos padrão. Os IDs nativos de texto são `body`, `heading` e `subheading`. O de matemática é `math`. As regiões de equação podem apontar para outro estilo com `mathStyle`. Os ajustes nos parágrafos e em `appearance` da equação têm precedência local. Nenhuma dessas propriedades altera a expressão ou seu resultado.

`styles.background`, `block.decoration.border` e `block.decoration.background` usam cor hexadecimal RGB com seis dígitos. Estilos e decorações são opcionais na versão 2. Editores anteriores que não reconhecem esses campos podem deixá-los de fora ao salvar. [Uso no editor](ESTILOS.md)
