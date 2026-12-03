# Fixtures de teste

Gerado por `npm run fixtures` a partir de `exemplo.txt` + `gabarito.txt`.

| Arquivo | O que é | Resultado esperado no corretor |
|---|---|---|
| `prova.pdf` | Prova (10 questões) + cartão-resposta em branco | — |
| `cartao-completo.png` | Cartão com **todas as respostas corretas** | **nota 10** |
| `cartao-uma-correta.png` | Cartão com **só a questão 1** respondida (correta) | **nota 1** |
| `template.json` | Template do cartão (coordenadas das bolhas) | carregar em "Template próprio" |
| `evaluation.json` | Gabarito para correção automática | carregar em "Template próprio" |
| `marker.png` | Marcador de canto usado pelo leitor | carregar em "Template próprio" |

Gabarito: `A,B,C,D,F,B,D,B,C,C`

## Como usar

1. Abra o app: `npm run dev` → http://localhost:5173
2. Em **Template próprio**, carregue `template.json`, `evaluation.json` e `marker.png`.
3. Em **Folha do aluno**, envie `cartao-completo.png` e clique em **Processar** → nota 10.
4. Envie `cartao-uma-correta.png` → nota 1, com as demais questões vazias.

Alternativa: clique em **Gerar PDF** com o texto de `exemplo.txt` — isso gera o mesmo
template e já o carrega no corretor.

Os PNGs estão a 200 DPI (o mesmo que uma digitalização); o PDF é vetorial e pode ser
impresso em 100% para gerar cartões reais.
