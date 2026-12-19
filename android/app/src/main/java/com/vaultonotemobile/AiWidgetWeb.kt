package com.vaultonotemobile

import android.content.BroadcastReceiver
import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale

/**
 * "web" blocks: one value read from a public JSON address (no keys), e.g. the
 * temperature from open-meteo. Only data is read - a dot path into the JSON -
 * nothing is executed. Fetched natively when the system redraws widgets
 * (at most every 30 minutes) or on a tap, never by waking the app.
 */
object AiWidgetWeb {
    private const val MIN_INTERVAL_MS = 30 * 60 * 1000L
    private const val MAX_BYTES = 256 * 1024
    private const val TIMEOUT_MS = 8000

    private data class Job(val schemaId: String, val block: JSONObject)

    private fun webBlocks(context: Context, schemaId: String): List<JSONObject> {
        val blocks = AiWidgetStore.payload(context, schemaId)?.optJSONObject("schema")?.optJSONArray("blocks") ?: return emptyList()
        return (0 until blocks.length()).mapNotNull { blocks.optJSONObject(it) }.filter { it.optString("type") == "web" }
    }

    /** Called from onUpdate: fetches the values older than 30 minutes, in the background. */
    fun refreshDue(context: Context, receiver: BroadcastReceiver, widgetIds: IntArray) {
        val now = System.currentTimeMillis()
        val jobs = widgetIds.toList().mapNotNull { AiWidgetStore.boundSchema(context, it) }.distinct().flatMap { schemaId ->
            webBlocks(context, schemaId)
                .filter { now - AiWidgetStore.stateLong(context, schemaId, it.optString("id"), "wt") >= MIN_INTERVAL_MS }
                .map { Job(schemaId, it) }
        }
        if (jobs.isEmpty()) return
        run(context.applicationContext, receiver.goAsync(), jobs)
    }

    /** A tap on the value: fetch it now unless it was fetched in the last minute. */
    fun fetchNow(context: Context, pending: BroadcastReceiver.PendingResult, schemaId: String, blockId: String) {
        val block = webBlocks(context, schemaId).firstOrNull { it.optString("id") == blockId }
        val fetchedAt = AiWidgetStore.stateLong(context, schemaId, blockId, "wt")
        if (block == null || System.currentTimeMillis() - fetchedAt < 60_000L) {
            pending.finish()
            return
        }
        run(context.applicationContext, pending, listOf(Job(schemaId, block)))
    }

    private fun run(context: Context, pending: BroadcastReceiver.PendingResult, jobs: List<Job>) {
        Thread {
            try {
                jobs.forEach { job ->
                    val blockId = job.block.optString("id")
                    // Stamped first: a failing address is retried in 30 minutes, not on every redraw.
                    AiWidgetStore.putStateLong(context, job.schemaId, blockId, "wt", System.currentTimeMillis())
                    val value = fetchValue(job.block)
                    if (value != null) AiWidgetStore.putState(context, job.schemaId, blockId, emptyMap(), mapOf("web" to value))
                }
                jobs.map { it.schemaId }.distinct().forEach { AiWidgetRenderer.refresh(context, it) }
            } catch (e: Exception) {
                // The widget keeps the last value it had.
            } finally {
                pending.finish()
            }
        }.start()
    }

    private fun fetchValue(block: JSONObject): String? {
        val address = block.optString("url")
        if (!address.startsWith("https://")) return null
        var connection: HttpURLConnection? = null
        return try {
            connection = (URL(address).openConnection() as HttpURLConnection).apply {
                connectTimeout = TIMEOUT_MS
                readTimeout = TIMEOUT_MS
                instanceFollowRedirects = false
                setRequestProperty("Accept", "application/json")
            }
            if (connection.responseCode !in 200..299) return null
            val out = ByteArrayOutputStream()
            connection.inputStream.use { input ->
                val buffer = ByteArray(8192)
                while (true) {
                    val read = input.read(buffer)
                    if (read < 0) break
                    out.write(buffer, 0, read)
                    if (out.size() > MAX_BYTES) return null
                }
            }
            val root = JSONTokener(out.toString("UTF-8")).nextValue()
            format(readPath(root, block.optString("path")), if (block.has("decimals")) block.optInt("decimals") else -1)
        } catch (e: Exception) {
            null
        } finally {
            connection?.disconnect()
        }
    }

    /** Same as readJsonPath in src/widgets/widgetRuntime.ts. */
    fun readPath(root: Any?, path: String): Any? {
        var current: Any? = root
        for (part in path.split(".")) {
            current = when (current) {
                is JSONObject -> if (current.has(part)) current.opt(part) else return null
                is JSONArray -> part.toIntOrNull()?.let { current.opt(it) } ?: return null
                else -> return null
            }
        }
        return if (current == JSONObject.NULL) null else current
    }

    fun format(value: Any?, decimals: Int): String? = when (value) {
        is Number -> when {
            decimals >= 0 -> String.format(Locale.US, "%.${decimals}f", value.toDouble())
            // 21.0 reads as 21, as JSON.stringify would write it.
            value.toDouble() == Math.floor(value.toDouble()) && Math.abs(value.toDouble()) < 1e15 -> value.toLong().toString()
            else -> value.toString()
        }
        is String -> value.trim().take(40).ifEmpty { null }
        is Boolean -> value.toString()
        else -> null
    }
}
