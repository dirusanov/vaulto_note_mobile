package com.vaultonotemobile

import org.json.JSONArray
import org.json.JSONObject

/**
 * What a widget shows at each size: one widget fits every size it is placed or
 * resized to. Same rules as src/widgets/widgetLayout.ts (unit-tested there):
 * the smallest shows the main block only, bigger sizes add rows; buttons stay
 * while there is room, lists are shortened rather than dropped.
 */
object AiWidgetLayout {
    const val TINY = "tiny"
    const val SMALL = "small"
    const val TALL = "tall"
    const val MEDIUM = "medium"
    const val LARGE = "large"

    /**
     * Sizes drawn ahead on Android 12+, with the room (dp) each needs at least
     * (the launcher picks the closest that fits). One row of cells can be up to
     * ~145 dp high (seen: 2×1 at 145×131 dp), two rows are more than 150 dp:
     * a narrow widget lower than that is the mini one. Same as sizeFor.
     */
    val SIZES: List<Triple<String, Float, Float>> = listOf(
        Triple(TINY, 40f, 40f),
        Triple(SMALL, 100f, 150f),
        Triple(TALL, 100f, 240f),
        Triple(MEDIUM, 240f, 100f),
        Triple(LARGE, 240f, 240f),
    )

    private val CAPACITY = mapOf(TINY to 1, SMALL to 4, MEDIUM to 5, TALL to 9, LARGE to 11)

    fun isNarrow(size: String) = size == TINY || size == SMALL || size == TALL

    fun sizeFor(widthDp: Int, heightDp: Int): String {
        val wide = widthDp >= 240
        if (heightDp in 1 until (if (wide) 100 else 150)) return TINY
        val high = heightDp >= 240
        return if (wide) (if (high) LARGE else MEDIUM) else (if (high) TALL else SMALL)
    }

    class Planned(val block: JSONObject, val limit: Int?)

    private fun count(block: JSONObject, key: String): Int? = block.optJSONArray(key)?.length()

    /** Mirrors blockWeight in widgetSchema.ts. */
    fun weight(block: JSONObject): Int = when (block.optString("type")) {
        "header", "buttons" -> 1
        "text" -> if (block.optString("size") == "l") 2 else 1
        "clock" -> if (block.optString("show", "time_date") == "time_date") 3 else 2
        "checklist" -> (count(block, "items") ?: 0) + if (block.optString("title").isNotEmpty()) 1 else 0
        "notes", "tasks" -> block.optInt("limit", 3)
        "agenda" -> block.optInt("limit", 5) + 1
        "events" -> if (block.optString("range") == "next") (if (block.optBoolean("record", true)) 3 else 2) else block.optInt("limit", 5) + 1
        "meetings" -> block.optInt("limit", 3) + if (block.optBoolean("actions", true)) 3 else 0
        "data" -> {
            val values = count(block, "symbols") ?: count(block, "ids") ?: 1
            when {
                block.optString("source") == "news" -> block.optInt("limit", 3) + 1
                values > 1 -> values + 1
                else -> 2
            }
        }
        else -> 2
    }

    /** (rows above the list, rows of the list) for blocks that can be shortened. */
    private fun listShape(block: JSONObject): Pair<Int, Int>? = when (block.optString("type")) {
        "notes", "tasks" -> Pair(0, block.optInt("limit", 3))
        "agenda" -> Pair(1, block.optInt("limit", 5))
        "events" -> if (block.optString("range") == "next") null else Pair(1, block.optInt("limit", 5))
        "meetings" -> Pair(if (block.optBoolean("actions", true)) 3 else 0, block.optInt("limit", 3))
        "checklist" -> Pair(if (block.optString("title").isNotEmpty()) 1 else 0, count(block, "items") ?: 0)
        "data" -> {
            val values = count(block, "symbols") ?: count(block, "ids") ?: 1
            when {
                block.optString("source") == "news" -> Pair(1, block.optInt("limit", 3))
                values > 1 -> Pair(1, values)
                else -> null
            }
        }
        else -> null
    }

    private fun blocksOf(schema: JSONObject): List<JSONObject> {
        val array = schema.optJSONArray("blocks") ?: JSONArray()
        return (0 until minOf(array.length(), 6)).mapNotNull { array.optJSONObject(it) }
    }

    private fun compactOf(schema: JSONObject, blocks: List<JSONObject>): List<JSONObject> {
        val ids = schema.optJSONArray("compact") ?: return emptyList()
        return (0 until ids.length()).mapNotNull { n -> blocks.firstOrNull { it.optString("id") == ids.optString(n) } }
    }

    private fun isHeader(block: JSONObject) = block.optString("type") == "header"
    private fun isButtons(block: JSONObject) = block.optString("type") == "buttons"

    fun hero(schema: JSONObject, blocks: List<JSONObject> = blocksOf(schema)): JSONObject? =
        compactOf(schema, blocks).firstOrNull { !isHeader(it) }
            ?: blocks.firstOrNull { !isHeader(it) && !isButtons(it) }
            ?: blocks.firstOrNull { !isHeader(it) }
            ?: blocks.firstOrNull()

    private fun alone(block: JSONObject) = Planned(block, if (listShape(block) != null) 1 else null)

    /**
     * 2x1: the main block alone; a date ("My day") keeps the first row of the list after it.
     * Mirrors planBlocks in widgetLayout.ts.
     */
    private fun tinyPlan(schema: JSONObject, blocks: List<JSONObject>): List<Planned> {
        val main = hero(schema, blocks) ?: return emptyList()
        if (main.optString("type") == "clock") {
            val list = blocks.firstOrNull { it.optString("type") in setOf("agenda", "tasks", "notes") }
            if (list != null) return listOf(Planned(main, null), Planned(list, 1))
        }
        return listOf(alone(main))
    }

    fun plan(schema: JSONObject, size: String): List<Planned> {
        val blocks = blocksOf(schema)
        if (blocks.isEmpty()) return emptyList()
        if (size == TINY) return tinyPlan(schema, blocks)
        val compact = if (size == SMALL) compactOf(schema, blocks).takeIf { it.isNotEmpty() } else null
        val candidates = compact ?: blocks
        var room = CAPACITY[size] ?: 5
        val chosen = LinkedHashMap<String, Planned>()

        val buttons = candidates.firstOrNull { isButtons(it) }
        if (buttons != null && room >= 3 && candidates.size > 1) {
            chosen[buttons.optString("id")] = Planned(buttons, null)
            room -= weight(buttons)
        }
        fun take(block: JSONObject) {
            val id = block.optString("id")
            if (chosen.containsKey(id)) return
            val w = weight(block)
            if (w <= room) {
                chosen[id] = Planned(block, null)
                room -= w
                return
            }
            val shape = listShape(block) ?: return
            if (room >= shape.first + 1) {
                val limit = minOf(shape.second, room - shape.first)
                chosen[id] = Planned(block, limit)
                room -= shape.first + limit
            }
        }
        val main = if (compact != null) compact.firstOrNull { !isHeader(it) && !isButtons(it) } else hero(schema, blocks)
        main?.let { take(it) }
        candidates.forEach { take(it) }
        if (chosen.isEmpty()) return listOfNotNull(hero(schema, blocks)?.let { alone(it) })
        return candidates.mapNotNull { chosen[it.optString("id")] }
    }

    /** Rows the plan expects to fill (list blocks at their limit). */
    fun plannedRows(planned: List<Planned>): Int = planned.sumOf { item ->
        item.limit?.let { (listShape(item.block)?.first ?: 0) + it } ?: weight(item.block)
    }

    /**
     * Little to show for the room: drawn centred. `used` counts the rows really drawn
     * (two tasks of a list of eight), so a short list in a 4×4 is centred too.
     * Mirrors isSparse in widgetLayout.ts.
     */
    fun isSparse(used: Int, size: String): Boolean = size != TINY && used > 0 && used * 3 <= (CAPACITY[size] ?: 5) * 2

    /** So little that a lone number is drawn large (one rate on a 4×4). */
    fun isLone(used: Int, size: String): Boolean = size != TINY && used > 0 && used * 3 <= (CAPACITY[size] ?: 5)

    /** Mirrors widgetDisplayName in widgetSchema.ts: the title, else the first words the widget shows. */
    fun displayName(schema: JSONObject): String {
        schema.optString("title").trim().takeIf { it.isNotEmpty() }?.let { return it }
        for (block in blocksOf(schema)) {
            val type = block.optString("type")
            val candidates = listOf(block.optString("title"), block.optString("label"), block.optString("place"),
                if (type == "header" || type == "text") block.optString("text") else "")
            val value = candidates.firstOrNull { it.isNotBlank() }?.trim()?.lineSequence()?.first() ?: continue
            return if (value.codePointCount(0, value.length) > 40) value.take(39) + "…" else value
        }
        return ""
    }
}
