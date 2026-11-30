package app.nossotudo.saude.mobile

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Bedtime
import androidx.compose.material.icons.rounded.MonitorHeart
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import kotlinx.coroutines.launch
import org.json.JSONObject

/**
 * Achados de triagem do Samsung Health Monitor (apneia, ritmo irregular) e confirmação de sono inconsistente (1.0.3).
 * O que a pessoa informa fica separado do resultado: nenhum estado quer dizer que a condição foi descartada,
 * confirmada ou tratada, e "avaliado" é a pessoa dizendo que conversou com um médico.
 */
fun tituloAchado(tipo: String?, sinal: String?): String = when {
    sinal != "DETECTED" -> "Resultado de triagem"
    tipo == "apneia" -> "Apneia do sono: sinais detectados"
    tipo == "ritmo_irregular" -> "Ritmo irregular: sinais detectados"
    else -> "Resultado de triagem"
}

/** Frase do estado, sempre como informação da pessoa. null = ainda não informou nada. */
fun estadoAchado(estado: String?, quando: String?): String? = when (estado) {
    "em_acompanhamento" -> "Você informou que está acompanhando" + (quando?.let { " ($it)" } ?: "")
    "avaliado" -> "Você informou que conversou com um médico" + (quando?.let { " ($it)" } ?: "")
    else -> null
}

/** Na tela Hoje: pendente em destaque, em acompanhamento reduzido; avaliado só no histórico (aba Saúde). */
fun achadosDaTelaHoje(d: JSONObject): List<JSONObject> = d.optJSONArray("achados").objetos().filter { it.optString("estado") != "avaliado" }

@Composable
internal fun BlocoAchados(d: JSONObject, aoInformar: (String) -> Unit) {
    achadosDaTelaHoje(d).forEach { CartaoAchado(it, reduzido = it.optString("estado") == "em_acompanhamento", aoInformar) }
}

@Composable
internal fun CartaoAchado(a: JSONObject, reduzido: Boolean, aoInformar: (String) -> Unit) {
    val ctx = LocalContext.current
    val escopo = rememberCoroutineScope()
    var ocupado by remember(a) { mutableStateOf(false) }
    var perguntarNota by remember(a) { mutableStateOf(false) }
    var nota by remember(a) { mutableStateOf("") }
    fun informar(resposta: String, texto: String?) = escopo.launch {
        ocupado = true
        val ok = chamar(ctx, "acompanhar") { put("alvo", "achado").put("alvo_id", a.optString("uid")).put("resposta", resposta); if (!texto.isNullOrBlank()) put("nota", texto) } != null
        ocupado = false
        aoInformar(if (ok) "Anotado" else "Não foi possível salvar. Tente de novo.")
    }
    val estado = a.optString("estado")
    val data = "${diaDe(a.txt("registrado_em"))}, ${horaDe(a.txt("registrado_em"))}"
    if (perguntarNota) AlertDialog(
        onDismissRequest = { perguntarNota = false }, containerColor = T.Elevada,
        title = { Text("Conversei com um médico", color = T.Texto) },
        text = { OutlinedTextField(nota, { nota = it.take(500) }, label = { Text("Orientação recebida (opcional)") }, modifier = Modifier.fillMaxWidth()) },
        confirmButton = { TextButton({ perguntarNota = false; informar("avaliado", nota) }) { Text("Salvar") } },
        dismissButton = { TextButton({ perguntarNota = false }) { Text("Cancelar") } },
    )
    Cartao {
        CabecalhoCartao(if (reduzido) "Em acompanhamento" else "Achado que merece avaliação médica", Icons.Rounded.MonitorHeart, if (reduzido) T.TextoSec else T.Alerta)
        Text(tituloAchado(a.txt("tipo"), a.txt("sinal")), style = T.Corpo.copy(fontWeight = FontWeight.SemiBold), color = if (reduzido) T.Texto else T.Alerta)
        TextoSec("${a.optString("fonte")} · registrado em $data", estilo = T.Legenda)
        estadoAchado(estado, a.txt("informado_em")?.let { diaDe(it) })?.let { TextoSec(it) }
        a.txt("nota")?.let { TextoSec("Orientação anotada: $it") }
        if (!reduzido) {
            TextoSec("Resultado de triagem, não é diagnóstico. Leve o resultado original do Samsung Health Monitor a um médico.")
            TextoSec("Com dor no peito, desmaio ou falta de ar, procure atendimento na hora.", estilo = T.Legenda)
        }
        Column(verticalArrangement = Arrangement.spacedBy(T.e2)) {
            if (estado != "em_acompanhamento" && estado != "avaliado") BotaoSecundario("Estou acompanhando", Modifier.fillMaxWidth(), !ocupado) { informar("em_acompanhamento", null) }
            if (estado != "avaliado") BotaoSecundario("Conversei com um médico", Modifier.fillMaxWidth(), !ocupado) { nota = ""; perguntarNota = true }
            if (estado == "em_acompanhamento" || estado == "avaliado") LinkAcao("Voltar a pendente") { informar("pendente", null) }
        }
        TextoSec("O que você informa não muda o resultado nem indica que foi descartado ou tratado.", estilo = T.Legenda, cor = T.TextoTer)
    }
}

private val RESPOSTAS_SONO = listOf("dormi_normal" to "Dormi normalmente", "dormi_mal" to "Dormi mal", "nao_sei" to "Não sei")

/** Sono contraditório: diz o que veio da origem, sem apresentar a duração como confiável, e pergunta como foi. */
@Composable
internal fun CartaoSonoInconsistente(d: JSONObject, nav: Nav, aoInformar: (String) -> Unit) {
    val p = d.optJSONObject("prontidao") ?: return
    val sono = p.optJSONObject("sono") ?: return
    if (sono.txt("estado") != "contraditorio") return
    val ctx = LocalContext.current
    val escopo = rememberCoroutineScope()
    val dada = d.optJSONObject("sono_confirmacao")?.txt("resposta")
    val noite = p.txt("dia") ?: return
    Cartao {
        CabecalhoCartao("Dados do sono inconsistentes", Icons.Rounded.Bedtime, T.Atencao)
        TextoSec((sono.txt("motivo") ?: "O registro importado se contradiz") + ". Esta noite não entra na avaliação; os estágios originais continuam guardados.")
        if (d.has("sono_confirmacao")) { // servidor sem a saude25 não manda a chave
            TextoSec(if (dada == null) "Como foi a sua noite?" else "O que você informou:", estilo = T.Legenda)
            Chips(RESPOSTAS_SONO.map { it.second }, RESPOSTAS_SONO.firstOrNull { it.first == dada }?.second) { rotulo ->
                val r = RESPOSTAS_SONO.first { it.second == rotulo }.first
                escopo.launch {
                    val ok = chamar(ctx, "acompanhar") { put("alvo", "sono").put("alvo_id", noite).put("resposta", r) } != null
                    aoInformar(if (ok) "Anotado" else "Não foi possível salvar. Tente de novo.")
                }
            }
            TextoSec("Sua resposta não substitui a medição.", estilo = T.Legenda, cor = T.TextoTer)
        }
        LinkAcao("Ver o registro original") { nav.abrir(Rota.SonoDetalhe(null)) }
    }
}
