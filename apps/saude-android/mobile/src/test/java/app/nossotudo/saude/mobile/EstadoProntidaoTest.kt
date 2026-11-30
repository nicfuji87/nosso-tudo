package app.nossotudo.saude.mobile

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class EstadoProntidaoTest {
    @Test fun provisoria_naoMostraNivelNemSugestao_mesmoAlto() {
        for (e in listOf("noite_em_andamento", "noite_incompleta", "aguardando_sono", "estado_novo")) {
            val r = estadoProntidao("alto", e, provisoria = true, sinais = 2)
            assertNull(e, r.nivel)
            assertEquals("Provisória", r.etiqueta)
            assertTrue(r.sugestaoTreino.contains("provisória"))
        }
    }

    // ------------------------------------------------ servidor anterior à saude25 (sem "avaliacao")
    @Test fun servidorAntigo_umSinal() {
        val r = estadoProntidao(null, "sinais_insuficientes", false, 1)
        assertNull(r.nivel)
        assertTrue(r.texto.contains("Só 1 de 3 sinais"))
    }

    @Test fun servidorAntigo_semDados() = assertEquals("Dados insuficientes hoje", estadoProntidao(null, "sem_dados", false, 0).titulo)

    @Test fun servidorAntigo_notaFinal_mantemOsTextos() {
        assertEquals("Recuperação dentro do habitual", estadoProntidao("alto", "final", false, 3).titulo)
        assertEquals("moderado", estadoProntidao("moderado", "final", false, 3).nivel)
        assertTrue(estadoProntidao("baixo", "final", false, 2).sugestaoTreino.contains("atividade leve"))
        assertNull(estadoProntidao("alto", null, false, null).etiqueta)
    }

    // ------------------------------------------------ saude25
    @Test fun semNota_cadaSituacaoTemSeuTexto() {
        fun t(av: String, v: Int, estado: String = "x") = estadoProntidao(null, estado, false, null, av, v, 9, 4)
        assertEquals("Avaliação parcial", t("parcial", 2).titulo)
        assertEquals("Dados insuficientes hoje", t("insuficiente", 1).titulo)
        assertTrue(t("insuficiente", 1).texto.contains("1 de 3"))
        assertEquals("Em calibração", t("calibracao", 3).titulo)
        assertTrue(t("calibracao", 3).texto.contains("9 noites de FC e 4 de VFC"))
        assertEquals("Noite em andamento", t("parcial", 2, "noite_em_andamento").titulo)
        assertEquals("Aguardando o sono", t("parcial", 2, "aguardando_sono").titulo)
        for (av in listOf("parcial", "insuficiente", "calibracao")) assertNull(t(av, 2).nivel)
    }

    @Test fun notaExperimental_naoRecomendaIntensidade() {
        for (av in listOf("experimental_provisoria", "experimental")) for (n in listOf("alto", "moderado", "baixo")) {
            val r = estadoProntidao(n, "final", false, 3, av, 3, 9, 9)
            assertTrue(r.texto.contains("experimental"))
            assertEquals("A nota é experimental e não indica intensidade de treino. Considere como você se sente.", r.sugestaoTreino)
        }
        assertTrue(estadoProntidao("alto", "final", false, 3, "experimental_provisoria").texto.contains("provisória"))
    }

    @Test fun atividadeDetectada_separaDecorridoLimiarELacunas() {
        assertEquals("22 min decorridos · 15 min com FC ≥ 100 · 5 min sem leitura", tempoDetectado(15, 22, 100, 5))
        assertEquals("22 min decorridos · 22 min com FC ≥ 100", tempoDetectado(22, 22, 100, 0))
        assertEquals("15 min", tempoDetectado(15, null, null, null))
        assertFalse(tempoDetectado(15, 22, 100, 5).contains("ativo"))
    }

    @Test fun estadoDoAchado_eSempreInformacaoDaPessoa() {
        assertNull(estadoAchado("pendente", null))
        for (e in listOf("em_acompanhamento", "avaliado")) {
            val t = estadoAchado(e, "3 dez")!!
            assertTrue(t.startsWith("Você informou"))
            for (proibida in listOf("resolvid", "descartad", "tratad", "curad", "sem apneia")) assertFalse(t.contains(proibida))
        }
        assertEquals("Apneia do sono: sinais detectados", tituloAchado("apneia", "DETECTED"))
    }
}
