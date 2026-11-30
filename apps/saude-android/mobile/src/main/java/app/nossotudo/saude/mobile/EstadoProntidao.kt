package app.nossotudo.saude.mobile

/**
 * Como a prontidão aparece na tela (1.0.2). A nota provisória mostra o número sem o nível nem a cor: na manhã de
 * 28/11 o cartão dizia "dentro do habitual" (83) e, com o sono, virou 72. Sem 2 sinais não há nota (saude24).
 * [nivel] é o que a tela pode usar para cor e sugestão: null quando a nota é provisória ou não existe.
 */
data class EstadoProntidao(val nivel: String?, val titulo: String, val texto: String, val etiqueta: String?, val sugestaoTreino: String)

fun estadoProntidao(nivel: String?, estadoNota: String?, provisoria: Boolean, sinais: Int?): EstadoProntidao = when {
    provisoria -> EstadoProntidao(
        null, "Nota provisória",
        when (estadoNota) {
            "noite_em_andamento" -> "A noite ainda está em andamento. A nota pode mudar depois que você acordar."
            "noite_incompleta" -> "O relógio ainda não enviou o fim da noite. A nota pode mudar quando ele sincronizar."
            "aguardando_sono" -> "Ainda sem o sono do Samsung Health. A nota pode cair quando ele chegar."
            else -> "Ainda faltam dados desta noite. A nota pode mudar."
        },
        "Provisória", "A nota de hoje ainda é provisória, então não há sugestão.",
    )
    nivel == null -> EstadoProntidao(
        null, "Dados insuficientes hoje",
        if (sinais != null && sinais > 0) "Só $sinais de 3 sinais medidos (mínimo 2): repouso, VFC e sono. Por isso não há nota hoje."
        else "Sem dados suficientes desta noite para calcular a prontidão.",
        null, "Sem dados suficientes desta noite para uma sugestão.",
    )
    else -> EstadoProntidao(
        nivel,
        when (nivel) {
            "alto" -> "Recuperação dentro do habitual"
            "moderado" -> "Recuperação um pouco abaixo do habitual"
            else -> "Recuperação abaixo do habitual"
        },
        when (nivel) {
            "alto" -> "Seus indicadores da noite estão no seu padrão pessoal."
            "moderado" -> "Alguns indicadores ficaram abaixo do seu padrão. Ajuste a intensidade ao que sentir."
            else -> "Seus indicadores sugerem priorizar descanso e atividades leves hoje."
        },
        null,
        when (nivel) {
            "baixo" -> "Sua recuperação estimada está abaixo do habitual. Técnica ou atividade leve combinam melhor com hoje."
            "moderado" -> "Alguns indicadores abaixo do seu padrão. Se treinar, ajuste a intensidade pela sensação."
            else -> "Seus indicadores estão no seu padrão pessoal."
        },
    )
}
