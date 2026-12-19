package com.vaultonotemobile

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Bundle
import java.util.Calendar

/**
 * Widgets built in Vaulto: one class per entry in the launcher's list (2x1, 2x2,
 * 4x2, 4x4). They draw alike; the layout follows the widget's real size
 * (AiWidgetLayout), and AiWidgetConfigureActivity picks what each one shows.
 * The system asks for a redraw every 30 minutes, which is enough to move day
 * counts and daily resets along without waking the app.
 */
open class AiWidgetProvider : AppWidgetProvider() {

    override fun onUpdate(context: Context, manager: AppWidgetManager, widgetIds: IntArray) {
        widgetIds.forEach { id ->
            // Placed from the in-app "Add to home screen": the schema is known even if the
            // launcher does not deliver the pin callback.
            if (AiWidgetStore.boundSchema(context, id) == null) {
                AiWidgetStore.takePendingPin(context)?.let { AiWidgetStore.bind(context, id, it) }
            }
            manager.updateAppWidget(id, AiWidgetRenderer.render(context, id))
        }
    }

    override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, appWidgetId: Int, newOptions: Bundle) {
        // Resized (before Android 12, which picks among the size layouts itself): redraw for the new size class.
        manager.updateAppWidget(appWidgetId, AiWidgetRenderer.render(context, appWidgetId))
    }

    override fun onDeleted(context: Context, widgetIds: IntArray) {
        widgetIds.forEach { AiWidgetStore.unbind(context, it) }
    }
}

class AiWidgetTinyProvider : AiWidgetProvider()
class AiWidgetSmallProvider : AiWidgetProvider()
class AiWidgetMediumProvider : AiWidgetProvider()
class AiWidgetLargeProvider : AiWidgetProvider()

/**
 * Taps inside a widget that change it in place: counter +/−/reset, checklist
 * items, the next phrase. Handled here without starting
 * React Native, so they work even when the app was never opened since boot.
 * Also binds a widget placed from the app to its schema.
 */
class AiWidgetActionReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == AiWidgetCalendar.ACTION_REFRESH) {
            context.getSharedPreferences("vaulto_ai_widgets", Context.MODE_PRIVATE).edit().remove("calendar_alarm_at").apply()
            AiWidgetRenderer.refresh(context)
            return
        }
        val appWidgetId = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
        val schemaId = intent.getStringExtra(AiWidgetRenderer.EXTRA_SCHEMA) ?: return
        when (intent.action) {
            AiWidgetRenderer.ACTION_PINNED -> {
                if (appWidgetId == AppWidgetManager.INVALID_APPWIDGET_ID) return
                AiWidgetStore.bind(context, appWidgetId, schemaId)
                AiWidgetStore.clearPendingPin(context)
                AppWidgetManager.getInstance(context).updateAppWidget(appWidgetId, AiWidgetRenderer.render(context, appWidgetId))
            }
            AiWidgetRenderer.ACTION_TAP -> {
                val blockId = intent.getStringExtra(AiWidgetRenderer.EXTRA_BLOCK) ?: return
                val op = intent.getStringExtra(AiWidgetRenderer.EXTRA_OP) ?: return
                applyTap(context, schemaId, blockId, op)
                AiWidgetRenderer.refresh(context, schemaId)
            }
        }
    }

    private fun applyTap(context: Context, schemaId: String, blockId: String, op: String) {
        val schema = AiWidgetStore.payload(context, schemaId)?.optJSONObject("schema") ?: return
        val blocks = schema.optJSONArray("blocks") ?: return
        val block = (0 until blocks.length()).mapNotNull { blocks.optJSONObject(it) }.firstOrNull { it.optString("id") == blockId } ?: return
        if (op.startsWith("tick:")) {
            // An open task from a note: the row index in the snapshot this widget shows.
            val index = op.removePrefix("tick:").toIntOrNull() ?: return
            val row = AiWidgetStore.snapshot(context, schemaId)?.optJSONObject("blocks")?.optJSONObject(blockId)
                ?.optJSONArray("rows")?.optJSONObject(index) ?: return
            val task = row.optJSONObject("task") ?: return
            val noteId = task.optString("n")
            val text = task.optString("t")
            if (noteId.isEmpty() || text.isEmpty()) return
            AiWidgetStore.addTick(context, schemaId, blockId, noteId, text)
            return
        }
        val now = Calendar.getInstance()
        val period = AiWidgetRenderer.periodKey(block.optString("reset", "never"), now)
        when (block.optString("type")) {
            "counter" -> {
                val step = block.optInt("step", 1).coerceIn(1, 1000)
                val current = AiWidgetRenderer.counterValue(context, schemaId, block, now)
                val next = when (op) {
                    "inc" -> current + step
                    "dec" -> current - step
                    "reset" -> 0
                    else -> return
                }.coerceIn(-1_000_000, 1_000_000)
                AiWidgetStore.putState(context, schemaId, blockId, mapOf("v" to next), mapOf("p" to period))
            }
            "checklist" -> {
                val index = op.removePrefix("toggle:").toIntOrNull() ?: return
                if (index !in 0..7) return
                val mask = AiWidgetRenderer.checklistMask(context, schemaId, block, now) xor (1 shl index)
                AiWidgetStore.putState(context, schemaId, blockId, mapOf("m" to mask), mapOf("p" to period))
            }
            "quote" -> {
                if (op != "next") return
                val count = block.optJSONArray("items")?.length() ?: return
                if (count == 0) return
                val next = (AiWidgetStore.stateInt(context, schemaId, blockId, "q", 0) + 1) % count
                AiWidgetStore.putState(context, schemaId, blockId, mapOf("q" to next))
            }
        }
    }
}
