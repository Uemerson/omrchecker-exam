# Prova corrigida

Cole o bloco abaixo no campo **Questões** da aba **1 · Gerar prova**.

Note que **cada questão precisa da linha `! CORRETAS:`** — é dela que o gabarito é gerado.
No texto original, só a primeira questão tinha essa linha; por isso o gabarito saiu incompleto.

```
? Quais são números primos?
A) 2
B) 4
C) 7
D) 9
E) 11
! CORRETAS: A, C, E
? Qual é a capital do Brasil?
A) Rio de Janeiro
B) São Paulo
C) Brasília
D) Salvador
E) Recife
! CORRETAS: C
? Quanto é 7 x 8?
A) 54
B) 56
C) 48
D) 64
E) 42
! CORRETAS: B
? Qual planeta é conhecido como planeta vermelho?
A) Vênus
B) Júpiter
C) Marte
D) Mercúrio
E) Saturno
! CORRETAS: C
```

## Pontos corrigidos

| Questão | Correção |
|---|---|
| 1 | já estava certa: `! CORRETAS: A, C, E` (múltiplas corretas) |
| 2 | faltava `! CORRETAS: C` |
| 3 | faltava `! CORRETAS: B` |
| 4 | faltava `! CORRETAS: C` |

## Resultado esperado

- Gabarito gerado: `ACE,C,B,C`
- Questão 1 aparece no PDF com “(marque todas as corretas)”.
- Cartão com todas as respostas certas → **nota 4**.

> Regra prática: uma linha `! CORRETAS:` por questão, com uma ou mais letras
> separadas por vírgula. Se alguma questão ficar sem ela, o app mostra o
> gabarito com `?` no lugar da resposta faltante e avisa quais questões são.
