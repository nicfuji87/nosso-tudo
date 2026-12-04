package app.nossotudo.saude.wear

import org.json.JSONArray
import org.json.JSONObject

/**
 * Diagnóstico da VFC (v0.9.11): por que os intervalos entre batimentos (IBI) ficam fora da conta.
 *
 * Desde 29/11 só ~55% dos batimentos entram na VFC, noite após noite, e o envio só dizia a porcentagem final.
 * Aqui cada IBI é contado pelo motivo da recusa, em blocos de 3 h das últimas 24 h, e vai no diagnóstico do envio:
 *   status ≠ 0 (o próprio SDK marcou como ruim) · fora de 300–2000 ms · salto > 20% do anterior · lote com batimento e sem IBI.
 * Assim dá para separar contato físico (o SDK marca como ruim ou nem entrega IBI) de regra nossa (salto).
 */
class DiagIbi(private val agora: () -> Long = System::currentTimeMillis) {
    private class Bloco(val inicio: Long) {
        var total = 0; var validos = 0; var status = 0; var faixa = 0; var salto = 0
        var lotesHr = 0; var lotesSemIbi = 0
        val codigos = HashMap<Int, Int>()
    }

    private val blocos = ArrayDeque<Bloco>()

    private fun bloco(ts: Long): Bloco {
        val inicio = ts - Math.floorMod(ts, BLOCO_MS)
        blocos.lastOrNull()?.takeIf { it.inicio == inicio }?.let { return it }
        val novo = Bloco(inicio)
        blocos.addLast(novo)
        val corte = agora() - 24 * 3_600_000L
        while (blocos.size > 1 && blocos.first().inicio + BLOCO_MS <= corte) blocos.removeFirst()
        return novo
    }

    enum class Motivo { VALIDO, STATUS, FAIXA, SALTO }

    @Synchronized
    fun ibi(motivo: Motivo, status: Int, ts: Long = agora()) {
        val b = bloco(ts)
        b.total++
        when (motivo) {
            Motivo.VALIDO -> b.validos++
            Motivo.STATUS -> { b.status++; b.codigos[status] = (b.codigos[status] ?: 0) + 1 }
            Motivo.FAIXA -> b.faixa++
            Motivo.SALTO -> b.salto++
        }
    }

    /** Um registro do lote com batimento válido; [temIbi] = veio lista de IBI junto. */
    @Synchronized
    fun loteHr(temIbi: Boolean, ts: Long = agora()) {
        val b = bloco(ts)
        b.lotesHr++
        if (!temIbi) b.lotesSemIbi++
    }

    /**
     * Compacto (cabe no limite do diagnóstico): "b" = [hora local de início, total, válidos, status, faixa, salto,
     * registros com batimento, registros sem IBI]; "st" = códigos de status ≠ 0 nas 24 h.
     */
    @Synchronized
    fun json(horaLocal: (Long) -> Int): JSONObject {
        val corte = agora() - 24 * 3_600_000L
        val vivos = blocos.filter { it.inicio + BLOCO_MS > corte }
        val arr = JSONArray()
        for (b in vivos) {
            arr.put(JSONArray(listOf(horaLocal(b.inicio), b.total, b.validos, b.status, b.faixa, b.salto, b.lotesHr, b.lotesSemIbi)))
        }
        val codigos = HashMap<Int, Int>()
        vivos.forEach { b -> b.codigos.forEach { (k, v) -> codigos[k] = (codigos[k] ?: 0) + v } }
        val st = JSONObject()
        codigos.entries.sortedByDescending { it.value }.take(6).forEach { st.put(it.key.toString(), it.value) }
        return JSONObject().put("v", 1).put("b", arr).put("st", st)
    }

    companion object {
        const val BLOCO_MS = 3 * 3_600_000L
    }
}
