# Fixtures de teste

Gerado por `npm run fixtures` a partir de `exemplo.txt` + `gabarito.txt`.

| Arquivo | O que é | Resultado esperado no corretor |
|---|---|---|
| `prova.pdf` | Prova (10 questões) + cartão-resposta em branco | — |
| `cartao-completo.png` | Cartão com **todas as respostas corretas** | **nota 10** |
| `cartao-uma-correta.png` | Cartão com **só a questão 1** respondida (correta) | **nota 1** |

Gabarito: `A,B,C,D,F,B,D,B,C,C`

## Como usar

1. Abra o app e gere/usar o template: clique em **Gerar PDF** com o texto de `exemplo.txt`
   (ou rode `npm run fixtures`, que já carrega o template no corretor).
2. Envie `cartao-completo.png` no campo **arquivo** e clique em **Processar** → nota 10.
3. Envie `cartao-uma-correta.png` → nota 1, com as demais questões vazias.

Os PNGs estão a 200 DPI (o mesmo que uma digitalização); o PDF é vetorial e pode ser
impresso em 100% para gerar cartões reais.
