# Fixtures de teste

Gerado por `npm run fixtures` a partir de `exemplo.txt` + `gabarito.txt`.

| Arquivo | O que é | Resultado esperado no corretor |
|---|---|---|
| `prova.pdf` | Prova (10 questões) + cartão-resposta em branco | — |
| `cartao-completo.png` | Cartão com **todas as respostas corretas** | **nota 10** |
| `cartao-uma-correta.png` | Cartão com **só a questão 1** respondida (correta) | **nota 1** |
| `template.json` | Template do cartão (opcional, para ferramentas externas) | — |
| `evaluation.json` | Gabarito (opcional) | — |
| `marker.png` | Marcador de canto (opcional) | — |

Gabarito: `ACE,B,C,D,F,B,C,B,D,C`

## Como usar

1. Abra o app: `npm run dev` → http://localhost:5173
2. Aba **2 · Corrigir cartão**.
3. Cole o gabarito `ACE,B,C,D,F,B,C,B,D,C` no campo **Gabarito**.
4. Envie `cartao-completo.png` e clique em **Processar** → nota 10.
5. Envie `cartao-uma-correta.png` → nota 1, com as demais questões vazias.

O cartão tem um QR com a própria geometria, então o corretor não precisa que a prova
tenha sido gerada na mesma sessão.

Os PNGs estão a 200 DPI (o mesmo que uma digitalização); o PDF é vetorial e pode ser
impresso em 100% para gerar cartões reais.
