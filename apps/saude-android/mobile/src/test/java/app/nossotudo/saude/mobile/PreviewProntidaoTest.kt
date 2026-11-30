package app.nossotudo.saude.mobile

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.unit.dp
import com.github.takahirom.roborazzi.captureRoboImage
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** Previews do cartão da prontidão (só com -Psaude.previews). Saída: PNGs em mobile/build/previews. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w412dp-h900dp-xhdpi")
class PreviewProntidaoTest {
    @get:Rule val regra = createComposeRule()

    @Before fun soQuandoPedido() = assumeTrue(System.getProperty("saude.previews") == "true")

    private fun dia(
        score: Int?, nivel: String?, estado: String, prov: Boolean, sinais: Int,
        faltando: List<String>, sonoEstado: String, fatores: List<Pair<String, Boolean>>,
    ): JSONObject {
        val p = JSONObject()
            .put("score", score ?: JSONObject.NULL).put("nivel", nivel ?: JSONObject.NULL)
            .put("confianca", if (nivel == null) JSONObject.NULL else "media")
            .put("estado_nota", estado).put("nota_provisoria", prov).put("referencia_provisoria", true)
            .put("algoritmo", "prontidao-v2").put("confianca_motivo", "$sinais de 3 sinais medidos")
            .put("faltando", JSONArray(faltando))
            .put("sono", JSONObject().put("estado", sonoEstado).put("horas", if (sonoEstado == "finalizado") 5.85 else JSONObject.NULL))
            .put(
                "entradas",
                JSONObject().put("fc", 64.7).put("fc_normal", 63.7)
                    .put("vfc", if ("vfc" in faltando) JSONObject.NULL else 29.2).put("vfc_normal", 33.2).put("sinais", sinais),
            )
            .put("fatores", JSONArray(fatores.map { JSONObject().put("texto", it.first).put("efeito", if (it.second) 0 else -5).put("aviso", it.second) }))
        return JSONObject().put("prontidao", p)
    }

    private fun tela(nome: String, d: JSONObject, titulo: String) {
        regra.mainClock.autoAdvance = false
        regra.setContent {
            SaudeTema {
                Column(Modifier.background(T.Fundo).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    CartaoProntidaoPrincipal(d, Nav(mutableListOf()) {}, abertoInicial = true)
                    CartaoProximoTreino(d, Nav(mutableListOf()) {})
                }
            }
        }
        regra.mainClock.advanceTimeBy(2_000)
        regra.onNodeWithText(titulo).assertExists()
        regra.onNodeWithText("null", substring = true).assertDoesNotExist()
        regra.onRoot().captureRoboImage(File("build/previews").apply { mkdirs() }.resolve("$nome.png").path)
    }

    @Test fun provisoria() = tela(
        "1_provisoria",
        dia(
            83, "alto", "aguardando_sono", true, 2, listOf("sono"), "aguardando",
            listOf("Repouso 65 bpm (normal 64)" to false, "Nota provisória: ainda sem o sono do Samsung Health — pode cair quando ele chegar" to true),
        ),
        "Nota provisória",
    )

    @Test fun insuficiente() = tela(
        "2_sem_nota",
        dia(
            null, null, "sinais_insuficientes", false, 1, listOf("vfc", "sono"), "contraditorio",
            listOf(
                "Repouso 63 bpm (normal 63)" to false,
                "VFC fora da nota: intervalos entre batimentos insuficientes (0 de 63 janelas com 80% ou mais; causa não identificada)" to true,
                "Sem nota: 1 de 3 sinais medidos (mínimo 2)" to true,
            ),
        ),
        "Dados insuficientes hoje",
    )

    @Test fun notaFinal() = tela(
        "3_final",
        dia(72, "moderado", "final", false, 3, emptyList(), "finalizado", listOf("Repouso 65 bpm (normal 64)" to false, "VFC 30 ms (normal 33)" to false)),
        "Recuperação um pouco abaixo do habitual",
    )
}
