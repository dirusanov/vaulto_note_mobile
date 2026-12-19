package com.vaultonotemobile

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * Widgets people built in Vaulto, kept where the home screen can draw them
 * without the app running: the schema (validated in JS, see
 * src/widgets/widgetSchema.ts), which placed widget shows which schema, the
 * state of counters/checklists changed by taps, and the snapshot of note data
 * the app wrote while unlocked. Nothing here needs the network, an account or
 * AI: a widget keeps working once it is saved.
 */
object AiWidgetStore {
    private const val PREFS = "vaulto_ai_widgets"
    private const val WIDGET = "w:"
    private const val BINDING = "b:"
    private const val STATE = "s:"
    private const val SNAPSHOT = "n:"
    private const val DATA = "d:"
    private const val STRINGS = "strings"
    private const val TICKS = "ticks"
    private const val PENDING_PIN = "pending_pin"
    private const val PENDING_PIN_AT = "pending_pin_at"
    private const val PENDING_PIN_MS = 120_000L

    private fun prefs(context: Context): SharedPreferences =
        context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    private fun parse(raw: String?): JSONObject? {
        if (raw == null) return null
        return try {
            JSONObject(raw)
        } catch (e: JSONException) {
            null
        }
    }

    // ─── schemas ──────────────────────────────────────────────────────────

    fun payload(context: Context, schemaId: String): JSONObject? =
        parse(prefs(context).getString(WIDGET + schemaId, null))

    fun rawPayload(context: Context, schemaId: String): String? =
        prefs(context).getString(WIDGET + schemaId, null)

    fun savePayload(context: Context, schemaId: String, payload: String) {
        prefs(context).edit().putString(WIDGET + schemaId, payload).apply()
    }

    fun schemaIds(context: Context): List<String> =
        prefs(context).all.keys.filter { it.startsWith(WIDGET) }.map { it.substring(WIDGET.length) }

    /** Forgets the schema, its state and snapshot. Placed widgets then ask to pick another. */
    fun deleteWidget(context: Context, schemaId: String) {
        val p = prefs(context)
        val editor = p.edit()
        editor.remove(WIDGET + schemaId)
        editor.remove(SNAPSHOT + schemaId)
        editor.remove(DATA + schemaId)
        val statePrefix = "$STATE$schemaId:"
        p.all.keys.filter { it.startsWith(statePrefix) }.forEach { editor.remove(it) }
        editor.apply()
    }

    // ─── placed widgets ───────────────────────────────────────────────────

    fun bind(context: Context, appWidgetId: Int, schemaId: String) {
        prefs(context).edit().putString(BINDING + appWidgetId, schemaId).apply()
    }

    fun boundSchema(context: Context, appWidgetId: Int): String? =
        prefs(context).getString(BINDING + appWidgetId, null)

    fun unbind(context: Context, appWidgetId: Int) {
        prefs(context).edit().remove(BINDING + appWidgetId).apply()
    }

    fun bindings(context: Context): Map<Int, String> {
        val result = HashMap<Int, String>()
        prefs(context).all.forEach { (key, value) ->
            if (key.startsWith(BINDING) && value is String) {
                key.substring(BINDING.length).toIntOrNull()?.let { result[it] = value }
            }
        }
        return result
    }

    /** The schema the next placed widget should show, while the pin dialog is open. */
    fun setPendingPin(context: Context, schemaId: String) {
        prefs(context).edit()
            .putString(PENDING_PIN, schemaId)
            .putLong(PENDING_PIN_AT, System.currentTimeMillis())
            .apply()
    }

    fun takePendingPin(context: Context): String? {
        val p = prefs(context)
        val schemaId = p.getString(PENDING_PIN, null) ?: return null
        val at = p.getLong(PENDING_PIN_AT, 0L)
        p.edit().remove(PENDING_PIN).remove(PENDING_PIN_AT).apply()
        return if (System.currentTimeMillis() - at in 0..PENDING_PIN_MS) schemaId else null
    }

    fun clearPendingPin(context: Context) {
        prefs(context).edit().remove(PENDING_PIN).remove(PENDING_PIN_AT).apply()
    }

    // ─── tap state (counters, checklists, phrases) ────────────

    private fun stateKey(schemaId: String, blockId: String, key: String) = "$STATE$schemaId:$blockId:$key"

    fun stateInt(context: Context, schemaId: String, blockId: String, key: String, fallback: Int): Int =
        try {
            prefs(context).getInt(stateKey(schemaId, blockId, key), fallback)
        } catch (e: ClassCastException) {
            fallback
        }

    fun stateString(context: Context, schemaId: String, blockId: String, key: String): String? =
        try {
            prefs(context).getString(stateKey(schemaId, blockId, key), null)
        } catch (e: ClassCastException) {
            null
        }

    fun putState(context: Context, schemaId: String, blockId: String, ints: Map<String, Int>, strings: Map<String, String?> = emptyMap()) {
        val editor = prefs(context).edit()
        ints.forEach { (key, value) -> editor.putInt(stateKey(schemaId, blockId, key), value) }
        strings.forEach { (key, value) ->
            if (value == null) editor.remove(stateKey(schemaId, blockId, key))
            else editor.putString(stateKey(schemaId, blockId, key), value)
        }
        editor.apply()
    }

    /** State of all blocks of one schema, for the in-app preview. */
    fun stateOf(context: Context, schemaId: String): JSONObject {
        val result = JSONObject()
        val prefix = "$STATE$schemaId:"
        prefs(context).all.forEach { (key, value) ->
            if (key.startsWith(prefix)) result.put(key.substring(prefix.length), value)
        }
        return result
    }

    // ─── note snapshot and strings ────────────────────────────────────────

    fun snapshot(context: Context, schemaId: String): JSONObject? =
        parse(prefs(context).getString(SNAPSHOT + schemaId, null))

    private fun isEmptyBlock(block: JSONObject?): Boolean {
        if (block == null) return true
        if (block.optBoolean("locked", false)) return false
        val rows = block.optJSONArray("rows")
        return if (rows != null) rows.length() == 0 else block.optDouble("value", 0.0) == 0.0
    }

    /**
     * A snapshot not made from a complete read of the notes ("complete" is not
     * true: the key was loading, a sync was writing, a note could not be
     * decrypted) never makes a block that showed something empty: that block
     * keeps what it showed. Returns the snapshot to store and whether a block was kept.
     */
    internal fun keepShownBlocks(previous: JSONObject?, next: JSONObject): Pair<JSONObject, Boolean> {
        if (next.optBoolean("complete", false) || previous == null) return next to false
        val nextBlocks = next.optJSONObject("blocks") ?: return next to false
        val shown = previous.optJSONObject("blocks") ?: return next to false
        var kept = false
        nextBlocks.keys().asSequence().toList().forEach { id ->
            val before = shown.optJSONObject(id)
            if (isEmptyBlock(nextBlocks.optJSONObject(id)) && !isEmptyBlock(before)) {
                nextBlocks.put(id, before)
                kept = true
            }
        }
        return next to kept
    }

    fun saveSnapshot(context: Context, schemaId: String, snapshot: String?) {
        val p = prefs(context)
        val editor = p.edit()
        val next = snapshot?.let { parse(it) }
        val (stored, kept) = if (next == null) null to false else keepShownBlocks(parse(p.getString(SNAPSHOT + schemaId, null)), next)
        if (stored == null) editor.remove(SNAPSHOT + schemaId) else editor.putString(SNAPSHOT + schemaId, stored.toString())
        if (kept) {
            // Rows kept from before: their ticks are not in the notes' text yet as far as this snapshot knows.
            editor.apply()
            return
        }
        // A fresh snapshot already reflects ticks the app wrote into notes; keep only those still waiting.
        val waiting = pendingTicks(context).let { list -> (0 until list.length()).mapNotNull { list.optJSONObject(it)?.optString("t") }.toSet() }
        val prefix = "$STATE$schemaId:"
        p.all.keys.filter { it.startsWith(prefix) && it.endsWith(":done") }.forEach { key ->
            val kept = doneFrom(p.getString(key, null)).filter { it in waiting }
            if (kept.isEmpty()) editor.remove(key) else editor.putString(key, JSONArray(kept).toString())
        }
        editor.apply()
    }

    // ─── ticks of tasks from notes (applied to the notes by the app) ──────

    private fun doneFrom(raw: String?): List<String> = try {
        val list = JSONArray(raw ?: "[]")
        (0 until list.length()).map { list.optString(it) }.filter { it.isNotEmpty() }
    } catch (e: JSONException) {
        emptyList()
    } catch (e: ClassCastException) {
        emptyList()
    }

    fun doneTasks(context: Context, schemaId: String, blockId: String): Set<String> =
        try {
            doneFrom(prefs(context).getString("$STATE$schemaId:$blockId:done", null)).toSet()
        } catch (e: ClassCastException) {
            emptySet()
        }

    fun pendingTicks(context: Context): JSONArray = try {
        JSONArray(prefs(context).getString(TICKS, "[]"))
    } catch (e: JSONException) {
        JSONArray()
    }

    /** A task ticked on the home screen: shown done at once, written into its note when the app opens. */
    @Synchronized
    fun addTick(context: Context, schemaId: String, blockId: String, noteId: String, text: String) {
        val p = prefs(context)
        val ticks = pendingTicks(context)
        if (ticks.length() < 200) ticks.put(JSONObject().put("n", noteId).put("t", text).put("at", System.currentTimeMillis()))
        val key = "$STATE$schemaId:$blockId:done"
        val done = (doneFrom(p.getString(key, null)) + text).distinct().takeLast(50)
        p.edit().putString(TICKS, ticks.toString()).putString(key, JSONArray(done).toString()).commit()
    }

    @Synchronized
    fun takeTicks(context: Context): String {
        val raw = pendingTicks(context).toString()
        prefs(context).edit().remove(TICKS).commit()
        return raw
    }

    /** Sign-out, encryption reset: no note text may stay on the home screen. */
    fun clearSnapshots(context: Context) {
        val p = prefs(context)
        val editor = p.edit()
        p.all.keys.filter { it.startsWith(SNAPSHOT) || (it.startsWith(STATE) && it.endsWith(":done")) }.forEach { editor.remove(it) }
        editor.remove(TICKS)
        editor.commit()
    }

    /** Rates, weather, news from the Vaulto server, as lines ready to show (written by the app). */
    fun data(context: Context, schemaId: String): JSONObject? =
        parse(prefs(context).getString(DATA + schemaId, null))

    fun rawData(context: Context, schemaId: String): String? = prefs(context).getString(DATA + schemaId, null)

    fun saveData(context: Context, schemaId: String, data: String?) {
        val editor = prefs(context).edit()
        if (data == null) editor.remove(DATA + schemaId) else editor.putString(DATA + schemaId, data)
        editor.apply()
    }

    fun strings(context: Context): JSONObject = parse(prefs(context).getString(STRINGS, null)) ?: JSONObject()

    fun saveStrings(context: Context, strings: String) {
        prefs(context).edit().putString(STRINGS, strings).apply()
    }
}
