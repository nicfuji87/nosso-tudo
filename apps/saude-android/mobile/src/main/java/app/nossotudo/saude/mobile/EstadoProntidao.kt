package app.nossotudo.saude.mobile

/**
 * Como a prontidão aparece na tela.
 * 1.0.2: nota provisória mostra o número sem o nível nem a cor (uma nota alta da madrugada caiu quando o sono chegou).
 * 1.0.3: com menos de 3 sinais não há nota (saude25); com nota, ela é experimental e não vira recomendação de treino.
 * [nivel] é o que a tela pode usar para cor: null quando a nota é provisória ou não existe.
 * Servidor anterior à saude25 não manda "avaliacao": os textos da 1.0.2 continuam valendo.
 */
data class EstadoProntidao(val nivel: String?, val titulo: String, val texto: String, val etiqueta: String?, val sugestaoTreino: String)

fun estadoProntidao(
    nivel: String?, estadoNota: String?, provisoria: Boolean, sinais: Int?,
    avaliacao: String? = null, validos: Int? = null, baseFc: Int? = null, baseVfc: Int? = null,
): EstadoProntidao = when {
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
    nivel == null -> semNota(estadoNota, sinais, avaliacao, validos, baseFc, baseVfc)
    else -> EstadoProntidao(
        nivel,
        when (nivel) {
            "alto" -> "Recuperação dentro do habitual"
            "moderado" -> "Recuperação um pouco abaixo do habitual"
            else -> "Recuperação abaixo do habitual"
        },
        when (avaliacao) {
            "experimental_provisoria" -> "Nota experimental, ainda não validada, com referência pessoal provisória."
            "experimental" -> "Nota experimental, ainda não validada."
            else -> when (nivel) {
                "alto" -> "Seus indicadores da noite estão no seu padrão pessoal."
                "moderado" -> "Alguns indicadores ficaram abaixo do seu padrão. Ajuste a intensidade ao que sentir."
                else -> "Seus indicadores sugerem priorizar descanso e atividades leves hoje."
            }
        },
        null,
        when {
            avaliacao != null -> "A nota é experimental e não indica intensidade de treino. Considere como você se sente."
            nivel == "baixo" -> "Sua recuperação estimada está abaixo do habitual. Técnica ou atividade leve combinam melhor com hoje."
            nivel == "moderado" -> "Alguns indicadores abaixo do seu padrão. Se treinar, ajuste a intensidade pela sensação."
            else -> "Seus indicadores estão no seu padrão pessoal."
        },
    )
}

private fun semNota(estadoNota: String?, sinais: Int?, avaliacao: String?, validos: Int?, baseFc: Int?, baseVfc: Int?): EstadoProntidao {
    val (titulo, texto) = when {
        avaliacao == null && sinais != null && sinais > 0 ->
            "Dados insuficientes hoje" to "Só $sinais de 3 sinais medidos: repouso, VFC e sono. Por isso não há nota hoje."
        avaliacao == null -> "Dados insuficientes hoje" to "Sem dados suficientes desta noite para calcular a prontidão."
        estadoNota == "noite_em_andamento" -> "Noite em andamento" to "A avaliação sai depois que você acordar e os 3 sinais chegarem."
        estadoNota == "aguardando_sono" -> "Aguardando o sono" to "A avaliação sai quando o sono do Samsung Health chegar."
        avaliacao == "parcial" -> "Avaliação parcial" to "2 de 3 sinais válidos. Os indicadores estão abaixo, sem nota."
        avaliacao == "calibracao" -> "Em calibração" to "Referência pessoal ainda curta: ${baseFc ?: 0} noites de FC e ${baseVfc ?: 0} de VFC (mínimo 7 de cada)."
        else -> "Dados insuficientes hoje" to "${validos ?: 0} de 3 sinais válidos: repouso, VFC e sono. Por isso não há nota hoje."
    }
    return EstadoProntidao(null, titulo, texto, null, "Sem dados suficientes desta noite para uma sugestão.")
}

/** Tempo de uma atividade detectada, sem chamar de "ativo" o que é só FC acima do limiar. Servidor antigo: só os minutos. */
fun tempoDetectado(minutos: Int, decorrido: Int?, limiar: Int?, semLeitura: Int?): String =
    if (decorrido == null || limiar == null) "$minutos min"
    else listOfNotNull(
        "$decorrido min decorridos", "$minutos min com FC ≥ $limiar", semLeitura?.takeIf { it > 0 }?.let { "$it min sem leitura" },
    ).joinToString(" · ")
