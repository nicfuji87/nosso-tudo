package app.nossotudo.saude.mobile

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.unit.dp
import com.github.takahirom.roborazzi.captureRoboImage
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** Telas do lote 1 com dados sintéticos: critérios 1, 2, 4 e 8 no celular. Com -Psaude.previews também grava PNGs. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w412dp-h1500dp-xhdpi")
class Lote1TelasTest {
    @get:Rule val regra = createComposeRule()
    private val nav = Nav(mutableListOf()) {}

    private fun achado(estado: String) = JSONObject().put("uid", "apneia:1").put("tipo", "apneia").put("sinal", "DETECTED")
        .put("registrado_em", "2026-10-05T10:15:00Z").put("fonte", "Samsung Health Monitor").put("estado", estado)
        .put("informado_em", if (estado == "pendente") JSONObject.NULL else "2026-12-03T12:00:00Z")
        .put("nota", if (estado == "avaliado") "Fazer polissonografia" else JSONObject.NULL)

    private fun atencao(n: Int) = JSONArray((1..n).map { JSONObject().put("id", "a$it").put("titulo", "Ponto $it").put("evidencia", "evidência $it").put("alvo", "fc").put("nivel", "info") })

    private fun dia(estadoAchado: String? = "pendente", nAtencao: Int = 6) = JSONObject()
        .put("achados", JSONArray(listOfNotNull(estadoAchado?.let { achado(it) })))
        .put("sono_confirmacao", JSONObject.NULL)
        .put("atencao", atencao(2)).put("atencao_todos", atencao(nAtencao))
        .put(
            "prontidao",
            JSONObject().put("dia", "2026-10-06").put("score", JSONObject.NULL).put("nivel", JSONObject.NULL).put("confianca", JSONObject.NULL)
                .put("avaliacao", "insuficiente").put("estado_nota", "sinais_insuficientes").put("nota_provisoria", false).put("referencia_provisoria", true)
                .put("faltando", JSONArray(listOf("vfc", "sono"))).put("algoritmo", "prontidao-v2")
                .put("sono", JSONObject().put("estado", "contraditorio").put("horas", JSONObject.NULL).put("horas_brutas", 0.67).put("motivo", "Samsung Health marcou 300 min acordado (70% da noite)"))
                .put("entradas", JSONObject().put("fc", 60.4).put("fc_normal", 61.0).put("sinais_validos", 1).put("base_fc", 12).put("base_vfc", 12))
                .put("fatores", JSONArray()),
        )

    private fun mostrar(nome: String, conteudo: @Composable () -> Unit) {
        regra.setContent {
            SaudeTema {
                Column(Modifier.background(T.Fundo).verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) { conteudo() }
            }
        }
        regra.waitForIdle()
        if (System.getProperty("saude.previews") == "true") regra.onRoot().captureRoboImage(File("build/previews").apply { mkdirs() }.resolve("$nome.png").path)
    }

    @Composable private fun hoje(d: JSONObject) {
        BlocoAchados(d) {}
        CartaoProntidaoPrincipal(d, nav)
        CartaoSonoInconsistente(d, nav) {}
        CartaoAtencao(d, nav)
    }

    @Test fun criterio1_apneiaNoTopoComFonteDataEOrientacao() {
        mostrar("4_lote1_hoje") { hoje(dia()) }
        regra.onNodeWithText("Apneia do sono: sinais detectados").assertExists()
        regra.onNodeWithText("Samsung Health Monitor · registrado em", substring = true).assertExists()
        regra.onNodeWithText("05/10", substring = true).assertExists()
        regra.onNodeWithText("não é diagnóstico", substring = true).assertExists()
        regra.onNodeWithText("não muda o resultado", substring = true).assertExists()
    }

    @Test fun criterio2_nadaCortadoEmSilencio() {
        mostrar("5_lote1_atencao") { hoje(dia()) }
        regra.onNodeWithText("Ponto 3").assertDoesNotExist()
        regra.onNodeWithText("Ver todos (6)").performScrollTo().performClick()
        regra.waitForIdle()
        regra.onNodeWithText("Ponto 6").assertExists()
    }

    @Test fun criterio4_sonoInconsistenteSemDuracao() {
        mostrar("6_lote1_sono") { hoje(dia()) }
        regra.onNodeWithText("Dados do sono inconsistentes").assertExists()
        regra.onNodeWithText("0h40", substring = true).assertDoesNotExist()
        regra.onNodeWithText("Dormi normalmente").assertExists()
        regra.onNodeWithText("Ver o registro original").assertExists()
        regra.onNodeWithText("null", substring = true).assertDoesNotExist()
    }

    @Test fun criterio8_semNotaNemNivelNoCartao() {
        mostrar("7_lote1_sem_nota") { hoje(dia()) }
        regra.onNodeWithText("Dados insuficientes hoje").assertExists()
        regra.onNodeWithText("Recuperação", substring = true).assertDoesNotExist()
        regra.onNodeWithText("Nota experimental").assertDoesNotExist()
    }

    @Test fun emAcompanhamento_reduzidoMasVisivel() {
        mostrar("8_lote1_acompanhamento") { hoje(dia("em_acompanhamento")) }
        regra.onNodeWithText("Em acompanhamento").assertExists()
        regra.onNodeWithText("Você informou que está acompanhando", substring = true).assertExists()
        regra.onNodeWithText("Achado que merece avaliação médica").assertDoesNotExist()
    }

    @Test fun avaliado_saiDeHojeMasFicaNoHistorico() {
        val d = dia("avaliado")
        mostrar("9_lote1_avaliado") {
            BlocoAchados(d) {}
            CartaoMonitor(JSONObject().put("apneia", JSONObject().put("sinal", "NOT_DETECTED")).put("ritmo_irregular", 0).put("achados", d.getJSONArray("achados")))
        }
        regra.onNodeWithText("Conversei com um médico").assertDoesNotExist()
        regra.onNodeWithText("Apneia do sono: sinais detectados", substring = true).assertExists() // mesmo com um negativo posterior
        regra.onNodeWithText("Você informou que conversou com um médico", substring = true).assertExists()
        regra.onNodeWithText("Fazer polissonografia", substring = true).assertExists()
    }

    /** Celular novo com o servidor atual (sem saude25): nenhum bloco novo, nada quebra. */
    @Test fun servidorAntigo_semBlocosNovos() {
        val d = dia().apply { remove("achados"); remove("atencao_todos"); remove("sono_confirmacao"); getJSONObject("prontidao").remove("avaliacao") }
        mostrar("10_lote1_servidor_antigo") { hoje(d) }
        regra.onNodeWithText("Achado que merece avaliação médica").assertDoesNotExist()
        regra.onNodeWithText("Dormi normalmente").assertDoesNotExist()
        regra.onNodeWithText("Ponto 2").assertExists()
        regra.onAllNodesWithText("Dados insuficientes hoje").fetchSemanticsNodes().let { check(it.size == 1) }
    }

    @Test fun quedaDaFc_textoNaoSobrepoeOValor() {
        val d = JSONObject().put("hrr", JSONArray(listOf(JSONObject().put("queda1", 9).put("modalidade", "Musculação").put("inicio", "2026-10-03T10:00:00Z").put("fc_fim", 140))))
        mostrar("11_lote1_queda_fc") { CartaoRecuperacaoCardiaca(d) }
        val v = regra.onNodeWithText("9 bpm").fetchSemanticsNode().boundsInRoot
        val t = regra.onNodeWithText("de queda em", substring = true).fetchSemanticsNode().boundsInRoot
        check(t.left >= v.right) { "texto ($t) sobre o valor ($v)" }
    }
}
