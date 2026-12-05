package app.nossotudo.saude.wear

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class DiagIbiTest {
    private val h = 3_600_000L
    private var agora = 100 * 24 * h // múltiplo de 3 h

    private fun diag() = DiagIbi { agora }
    private val horaUtc: (Long) -> Int = { ((it / h) % 24).toInt() }

    @Test fun contaCadaMotivoNoBlocoCerto() {
        val d = diag()
        repeat(5) { d.ibi(DiagIbi.Motivo.VALIDO, 0, agora + 10) }
        repeat(3) { d.ibi(DiagIbi.Motivo.STATUS, -1, agora + 20) }
        d.ibi(DiagIbi.Motivo.STATUS, 2, agora + 30)
        d.ibi(DiagIbi.Motivo.FAIXA, 0, agora + 40)
        repeat(2) { d.ibi(DiagIbi.Motivo.SALTO, 0, agora + 50) }
        d.loteHr(temIbi = true, agora + 60); d.loteHr(temIbi = false, agora + 70)
        val j = d.json(horaUtc)
        val b = j.getJSONArray("b")
        assertEquals(1, b.length())
        assertEquals("[0,12,5,4,1,2,2,1]", b.getJSONArray(0).toString())
        assertEquals(3, j.getJSONObject("st").getInt("-1"))
        assertEquals(1, j.getJSONObject("st").getInt("2"))
    }

    @Test fun guardaSo24hEmBlocosDe3h() {
        val d = diag()
        for (k in 0 until 10) d.ibi(DiagIbi.Motivo.VALIDO, 0, agora + k * 3 * h) // 30 h de dados
        agora += 29 * h
        val b = d.json(horaUtc).getJSONArray("b")
        assertEquals(9, b.length()) // 8 blocos inteiros + o que está na borda das 24 h
        assertEquals(3, b.getJSONArray(0).getInt(0)) // o mais antigo ainda vivo (3h–6h) cruza o corte das 5h
    }

    @Test fun cabeNoLimiteDoDiagnostico() {
        val d = diag()
        for (k in 0 until 8) for (s in -10..10) d.ibi(DiagIbi.Motivo.STATUS, s, agora + k * 3 * h)
        agora += 23 * h
        val txt = d.json(horaUtc).toString()
        assertTrue("tamanho ${txt.length}", txt.length < 500)
        assertEquals(6, d.json(horaUtc).getJSONObject("st").length())
    }
}
