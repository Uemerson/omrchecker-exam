# omrchecker-js

Port fiel do [OMRChecker](https://github.com/Udayraj123/OMRChecker) para **TypeScript + OpenCV.js**, rodando 100% no navegador (sem servidor, sem Python).

Pipeline: marcadores de canto → retificação de perspectiva → amostragem de bolhas → threshold global/local → resposta → correção contra gabarito.

## Rodando

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # bundle de produção em dist/
npm run test:browser
```

O app tem duas abas:

- **1 · Gerar prova** — escreve a prova e baixa o PDF (questões + cartão-resposta).
- **2 · Corrigir gabarito** — envia a foto do cartão e devolve as respostas e a nota.

O corretor precisa do gabarito: ele define quantas questões ler e quais são as respostas
corretas. O cartão tem layout fixo (5 bolhas A–E por questão), então o app monta o template
sozinho — não é preciso que a prova tenha sido gerada na mesma sessão nem carregar arquivos.

**Provas grandes:** cada folha de cartão comporta **250 questões**. Acima disso o PDF traz
várias folhas (ex.: 260 → folha 1 com 250 e folha 2 com 10; 2.094 → 9 folhas).

Cada folha carrega um **QR pequeno** (≈1,6 cm) com `{ folha, total, id da prova }`:

```json
{ "v": 1, "s": 6, "p": 9, "e": "a3f9c2d1" }
```

No corretor, **selecione vários arquivos de uma vez**: a folha é identificada **pelo QR**, de forma
determinística, então **a ordem não importa** e não depende de acertos. O total é somado
automaticamente. Se o QR não for lido (foto ruim) ou a folha pertencer a outra prova, o app
**recusa** em vez de corrigir contra o gabarito errado. Use as setas **‹ ›** no resultado para
revisar cada folha processada.

> `public/vendor/opencv.js` não fica no git: `npm install`/`predev`/`prebuild` copiam o build de `node_modules`.

## Status de paridade (medido, não prometido)

`npm run test:browser` roda o app buildado em Chromium headless e compara com o esperado:

| Sample | O que exercita | Resultado |
|---|---|---|
| **Sample 4** | `GaussianBlur`, sem marcador, MCQ + múltipla correta, `evaluation.json` | **11/11 respostas exatas, nota 33/33** |
| **Sample 5** | `CropOnMarkers`, custom labels (Roll/2 dígitos), seções de pontuação | Lê exatamente as marcações visíveis na folha, inclusive `q18 = "AD"` (multi-marcado) — nota -4 porque a folha é de um aluno com respostas erradas |
| Sample 1 | Foto de celular + `CropPage` | **Falha parcial**: a detecção de página pega o quadro interno, não a folha. Ver limitações |

Tempo de leitura no navegador: ~200–320 ms por folha (depois do OpenCV carregado).

## Gerar prova + cartão-resposta

Aba **1 · Gerar prova**:

1. escreva as questões no formato abaixo (ou deixe o exemplo que já vem);
2. opcionalmente escreva as instruções da prova;
3. clique em **Gerar PDF**.

Formato:

```
? Quais são números primos?
A) 2
B) 4
C) 7
D) 9
E) 11
! CORRETAS: A, C, E
? Quanto é 7 x 8?
A) 54
B) 56
C) 48
D) 64
! CORRETAS: B
```

- `?` começa uma questão, `A)`..`H)` são as alternativas (2 a 8 por questão).
- `! CORRETAS: A, C, E` marca **uma ou várias** alternativas corretas e gera o gabarito.
- Questões com várias corretas são impressas com “(marque todas as corretas)” e a resposta lida é a concatenação (ex.: `ACE`).
- O cartão usa sempre 5 bolhas (A–E) por questão; questões com menos alternativas simplesmente
  deixam as últimas bolhas sem uso. Máximo de 5 alternativas por questão.
- O gabarito gerado aparece em um campo copiável logo abaixo do botão, e também é preenchido
  automaticamente na aba **2 · Corrigir gabarito** (formato `ACE,B,C,...`).
- Se alguma questão ficar sem `! CORRETAS:`, o gabarito mostra `?` no lugar e avisa quais questões faltam.

O PDF sai com as questões paginadas em duas colunas e, ao final, um cartão-resposta em branco. Cada cartão tem 4 marcadores de canto, **2 a 8 alternativas por questão**
(definido por cada questão, sem configuração) e capacidade para **100 questões em 2 colunas** ou **150 em 3 colunas** (o layout troca sozinho).

O cartão-resposta termina com 4 marcadores de canto e uma grade de **5 bolhas por questão**
(A–E). Na aba **2 · Corrigir gabarito**:

1. cole o gabarito (`A,C,ACE,...`) — ele define o número de questões;
2. (opcional) informe a **nota máxima** — em branco, vale 1 ponto por questão;
3. envie a foto ou use a câmera;
4. clique em **Processar**.

Exemplo: 10 questões com nota máxima 10 → 1 ponto por questão. Nota máxima 100 → 10 pontos
por questão. A nota aparece como `Nota: 85 / 100`.

O leitor monta o template a partir do gabarito e amostra as bolhas do cartão.

## Cartões de teste (`tests/`)

```bash
npm run fixtures:set   # regenera os cartões a partir de tests/single-sheet/answer-key.txt
npm run test:sheets    # lê os cartões pelo motor e confere as notas
```

`tests/single-sheet/answer-key.txt` tem 250 questões (respostas simples e múltiplas). A partir dele são gerados:

| Arquivo | Preenchimento | Nota |
|---|---|---|
| `sheet-100.png` | todas corretas | 250 |
| `sheet-partial.png` | ~50% respondido aleatoriamente | aleatória (ex.: 7) |
| `sheet-10.png` | 10% de acertos | 25 |
| `sheet-30.png` | 30% de acertos | 75 |
| `exam.pdf` | prova + cartão-resposta em branco | — |

Os PNGs saem a 200 DPI (simulando uma digitalização) e podem ser enviados direto no corretor.
O cartão usa 5 colunas — 250 questões por folha. Acima disso o gerador cria várias folhas
automaticamente; o teste `npm run test:multisheet` cobre o caso de 260 questões (2 folhas).

### Prova de 2.095 questões (`tests/multi-sheet/`)

```bash
npm run fixtures:multi-sheet
```

Gera **9 folhas** de cartão e 4 preenchimentos (36 PNGs + PDF), validando a soma das notas:

| Variante | Nota |
|---|---|
| `sheet-100-1..9.png` | 2095 |
| `sheet-10-1..9.png` | 210 |
| `sheet-30-1..9.png` | 629 |
| `sheet-partial-1..9.png` | aleatória (ex.: 45) |

## Uso como biblioteca

```ts
import { loadOpenCV, OmrEngine } from "omrchecker-js";

const cv = await loadOpenCV();                      // carrega vendor/opencv.js
const engine = await OmrEngine.create({
  cv,
  template,                                         // template.json
  config,                                           // opcional (defaults aplicados)
  evaluation,                                       // opcional
  relativeDir: "/samples/sample5",
  resolveAsset: (p) => loadGray(`${base}/${p}`),    // marcador → cv.Mat
});

const result = await engine.processImage(file, file.name);
// result.concatenated → { q1: "C", Roll: "123456789", ... }
// result.score        → nota (quando há evaluation.json)
// result.explanation  → linhas da tabela de correção
// result.finalMarked  → cv.Mat anotado (chame .delete())
```

## Armadilhas do OpenCV.js que este port resolve

1. **UMD + ESM**: o bundle faz `root.cv = factory(this)`. Importado como módulo, `this` é `undefined` e a inicialização quebra. Solução: carregar como `<script>` clássico (`src/opencv.ts`).
2. **Thenable infinito**: o módulo tem `then(cb)` do emscripten. `await cv` / `resolve(cv)` dispara adoção recursiva e congela o event loop. Solução: remover `then` antes de resolver.
3. **Memória**: todo `Mat` intermediário é liberado explicitamente; ROI é deletada após `mean()`.
4. **EXIF**: o `cv2.imread` ignora orientação; por fidelidade usamos `imageOrientation: "none"`. Fotos de celular reais podem precisar de rotação extra.

Divergências de port encontradas e corrigidas durante a validação:
- `order_points`: o Python usa `np.diff` (= `y - x`); usar `x - y` transpunha a imagem.
- `CropPage`: o warp deve ser feito na imagem normalizada, não na original (era isso que fazia o `CropOnMarkers` seguinte falhar).

## O que foi portado

| Original (Python) | Port (TS) |
|---|---|
| `core.py` — `ImageInstanceOps`, thresholds, alinhamento | `src/core/omr.ts` |
| `template.py` — `Template`, `FieldBlock`, `Bubble` | `src/core/template.ts` |
| `evaluation.py` — gabaritos, seções, pontuação ponderada | `src/core/evaluation.ts` |
| `utils/image.py` | `src/utils/image-utils.ts` |
| `utils/parsing.py` | `src/utils/parsing.ts` |
| `processors/*` | `src/core/processors/*` |
| `defaults/*`, `constants/*` | `src/config/defaults.ts`, `src/constants.ts` |

## Limitações conhecidas

- **CLI/planilhas** não existem: o resultado é objeto JSON; CSV/relatórios ficam na aplicação.
- **PDF**: não implementado. Renderize com `pdf.js` para canvas e passe por `processImage`.
- **`FeatureBasedAlignment`**: portado com ORB + BFMatcher, mas depende do build do OpenCV.js expor essas APIs (não validado com o sample 6).
- **`CropPage`**: funciona nos samples com borda visível, falha em fotos muito próximas (sample 1).
- **`round()`**: `Math.round` em vez do arredondamento bancário do Python (diferença só em `.5` exatos).
- **Debug visual**: `matplotlib`/`cv2.imshow`/tabelas `rich` foram removidos; `finalMarked` e `imageInstanceOps.lastDebug` substituem.

## Estrutura

```
src/
  index.ts              API pública
  engine.ts             fachada (equivalente ao entry.py por imagem)
  opencv.ts             carregamento do OpenCV.js (UMD + thenable)
  types.ts              tipos de template/config/evaluation
  config/defaults.ts    CONFIG_DEFAULTS + merge
  core/
    template.ts         layout, bolhas, custom labels
    omr.ts              motor de leitura
    evaluation.ts       correção/pontuação
    processors/         CropOnMarkers, CropPage, ORB, builtins
  utils/
    image-utils.ts      primitivas OpenCV
    parsing.ts          ranges, concatenação, CSV de gabarito
  adapters/
    browser-image.ts    Blob/URL → Mat cinza
  exam/
    layout.ts           geometria do cartão (mesma usada no PDF e no template)
    pdf.ts              jsPDF: questões + cartões + marcadores
    standalone.ts       template do cartão (layout fixo de 5 alternativas)
    marker.ts           marcador (PDF vetorial + PNG para o matcher)
    parse.ts            parser do formato de questões e gabarito
scripts/
  copy-opencv.mjs       copia o bundle para public/vendor
  browser-smoke.mjs     teste end-to-end em Chromium headless
  exam-smoke.mjs        gera PDF, rasteriza com pdftoppm e lê o cartão de volta
public/samples/         imagens e templates do repositório original
```

## Licença

MIT. O código original é © Udayraj Deshmukh e contribuidores — ver `UPSTREAM_LICENSE`.
