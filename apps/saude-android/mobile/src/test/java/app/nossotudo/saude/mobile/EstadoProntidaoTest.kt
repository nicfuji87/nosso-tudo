package app.nossotudo.saude.mobile

import org.junit.Assert.assertEquals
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

    @Test fun umSinal_explicaQuantosForamMedidos() {
        val r = estadoProntidao(null, "sinais_insuficientes", false, 1)
        assertNull(r.nivel)
        assertTrue(r.texto.contains("Só 1 de 3 sinais"))
    }

    @Test fun semDados() = assertEquals("Dados insuficientes hoje", estadoProntidao(null, "sem_dados", false, 0).titulo)

    @Test fun notaFinal_mantemOsTextosDeAntes() {
        assertEquals("Recuperação dentro do habitual", estadoProntidao("alto", "final", false, 3).titulo)
        assertEquals("moderado", estadoProntidao("moderado", "final", false, 3).nivel)
        assertEquals("Recuperação abaixo do habitual", estadoProntidao("baixo", "final", false, 2).titulo)
    }

    /** Resposta guardada de antes da saude23 (sem estado_nota): continua funcionando. */
    @Test fun respostaAntigaSemEstado() = assertNull(estadoProntidao("alto", null, false, null).etiqueta)
}
