package com.vaultonotemobile

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Intent
import android.os.Build
import android.os.Bundle
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import org.json.JSONException
import org.json.JSONObject

/**
 * The app's side of AI-built widgets (src/widgets/widgetBridge.ts): saves the
 * validated schemas natively, places a widget with the launcher's pin dialog,
 * writes the note snapshot and clears it on sign-out.
 */
class AiWidgetsModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    override fun getName(): String = "AiWidgets"

    private val context get() = reactContext.applicationContext

    private fun isJsonObject(value: String): Boolean = try {
        JSONObject(value)
        true
    } catch (e: JSONException) {
        false
    }

    @ReactMethod
    fun saveWidget(schemaId: String, payload: String, promise: Promise) {
        if (schemaId.isEmpty() || !isJsonObject(payload)) {
            promise.reject("AI_WIDGET_INVALID", "Not a widget")
            return
        }
        try {
            AiWidgetStore.savePayload(context, schemaId, payload)
            AiWidgetRenderer.refresh(context, schemaId)
            promise.resolve(true)
        } catch (e: RuntimeException) {
            promise.reject("AI_WIDGET_SAVE_FAILED", e)
        }
    }

    @ReactMethod
    fun deleteWidget(schemaId: String, promise: Promise) {
        try {
            AiWidgetStore.deleteWidget(context, schemaId)
            AiWidgetRenderer.refresh(context, schemaId)
            promise.resolve(true)
        } catch (e: RuntimeException) {
            promise.reject("AI_WIDGET_DELETE_FAILED", e)
        }
    }

    /** [{ id, payload, placed }]: placed counts the widgets on the home screen showing it. */
    @ReactMethod
    fun listWidgets(promise: Promise) {
        try {
            val placedIds = AiWidgetRenderer.allWidgetIds(context).toSet()
            val bindings = AiWidgetStore.bindings(context).filterKeys { it in placedIds }
            val result = Arguments.createArray()
            AiWidgetStore.schemaIds(context).forEach { id ->
                val payload = AiWidgetStore.rawPayload(context, id) ?: return@forEach
                val item = Arguments.createMap()
                item.putString("id", id)
                item.putString("payload", payload)
                item.putInt("placed", bindings.values.count { it == id })
                result.pushMap(item)
            }
            promise.resolve(result)
        } catch (e: RuntimeException) {
            promise.reject("AI_WIDGET_LIST_FAILED", e)
        }
    }

    @ReactMethod
    fun getState(schemaId: String, promise: Promise) {
        try {
            promise.resolve(AiWidgetStore.stateOf(context, schemaId).toString())
        } catch (e: RuntimeException) {
            promise.reject("AI_WIDGET_STATE_FAILED", e)
        }
    }

    /** Words the widgets show (in the app's language), redrawing all of them. */
    @ReactMethod
    fun setStrings(strings: String, promise: Promise) {
        if (!isJsonObject(strings)) {
            promise.resolve(false)
            return
        }
        try {
            AiWidgetStore.saveStrings(context, strings)
            AiWidgetRenderer.refresh(context)
            promise.resolve(true)
        } catch (e: RuntimeException) {
            promise.reject("AI_WIDGET_STRINGS_FAILED", e)
        }
    }

    @ReactMethod
    fun isPinSupported(promise: Promise) {
        val supported = try {
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
                AppWidgetManager.getInstance(context).isRequestPinAppWidgetSupported
        } catch (e: RuntimeException) {
            false
        }
        promise.resolve(supported)
    }

    /** Opens the launcher's "add widget" dialog. True means the dialog was shown, not accepted. */
    @ReactMethod
    fun requestPin(schemaId: String, size: String, promise: Promise) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            promise.resolve(false)
            return
        }
        try {
            val manager = AppWidgetManager.getInstance(context)
            if (!manager.isRequestPinAppWidgetSupported) {
                promise.resolve(false)
                return
            }
            AiWidgetStore.setPendingPin(context, schemaId)
            val callback = Intent(context, AiWidgetActionReceiver::class.java).apply {
                action = AiWidgetRenderer.ACTION_PINNED
                putExtra(AiWidgetRenderer.EXTRA_SCHEMA, schemaId)
            }
            // Mutable: the launcher adds EXTRA_APPWIDGET_ID of the placed widget.
            val mutable = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0
            val pending = PendingIntent.getBroadcast(
                context, schemaId.hashCode(), callback, PendingIntent.FLAG_UPDATE_CURRENT or mutable
            )
            val provider = ComponentName(context, AiWidgetRenderer.providerFor(size))
            // The dialog shows this widget, not the list's sample (launchers that support it).
            val extras = try {
                AiWidgetRenderer.renderFor(context, AppWidgetManager.INVALID_APPWIDGET_ID, schemaId, size)
                    ?.let { preview -> Bundle().apply { putParcelable(AppWidgetManager.EXTRA_APPWIDGET_PREVIEW, preview) } }
            } catch (e: RuntimeException) {
                null
            }
            promise.resolve(manager.requestPinAppWidget(provider, extras, pending))
        } catch (e: RuntimeException) {
            promise.reject("AI_WIDGET_PIN_FAILED", e)
        }
    }

    /** A widget added from the launcher's list gets its schema chosen in the app. */
    @ReactMethod
    fun bindWidget(appWidgetId: Double, schemaId: String, promise: Promise) {
        try {
            val id = appWidgetId.toInt()
            if (id !in AiWidgetRenderer.allWidgetIds(context)) {
                promise.resolve(false)
                return
            }
            AiWidgetStore.bind(context, id, schemaId)
            AppWidgetManager.getInstance(context).updateAppWidget(id, AiWidgetRenderer.render(context, id))
            promise.resolve(true)
        } catch (e: RuntimeException) {
            promise.reject("AI_WIDGET_BIND_FAILED", e)
        }
    }

    @ReactMethod
    fun setSnapshot(schemaId: String, snapshot: String?, promise: Promise) {
        try {
            AiWidgetStore.saveSnapshot(context, schemaId, snapshot?.takeIf { isJsonObject(it) })
            AiWidgetRenderer.refresh(context, schemaId)
            promise.resolve(true)
        } catch (e: RuntimeException) {
            promise.reject("AI_WIDGET_SNAPSHOT_FAILED", e)
        }
    }

    /** Calendar events for the in-app preview (as the widget reads them); null without calendar access. */
    @ReactMethod
    fun getCalendarEvents(from: Double, to: Double, promise: Promise) {
        try {
            val events = AiWidgetCalendar.events(context, from.toLong(), to.toLong(), System.currentTimeMillis(), 12)
            if (events == null) {
                promise.resolve(null)
                return
            }
            val list = org.json.JSONArray()
            events.forEach { list.put(JSONObject().put("title", it.title).put("begin", it.begin).put("allDay", it.allDay)) }
            promise.resolve(list.toString())
        } catch (e: RuntimeException) {
            promise.resolve(null)
        }
    }

    @ReactMethod
    fun getSnapshot(schemaId: String, promise: Promise) {
        promise.resolve(AiWidgetStore.snapshot(context, schemaId)?.toString())
    }

    @ReactMethod
    fun setData(schemaId: String, data: String?, promise: Promise) {
        try {
            AiWidgetStore.saveData(context, schemaId, data?.takeIf { isJsonObject(it) })
            AiWidgetRenderer.refresh(context, schemaId)
            promise.resolve(true)
        } catch (e: RuntimeException) {
            promise.reject("AI_WIDGET_DATA_FAILED", e)
        }
    }

    @ReactMethod
    fun getData(schemaId: String, promise: Promise) {
        promise.resolve(AiWidgetStore.rawData(context, schemaId))
    }

    /** Tasks ticked on the home screen since the last call: [{n: noteId, t: item text, at}]. */
    @ReactMethod
    fun takeTicks(promise: Promise) {
        promise.resolve(AiWidgetStore.takeTicks(context))
    }

    @ReactMethod
    fun refreshAll(promise: Promise) {
        AiWidgetRenderer.refresh(context)
        promise.resolve(true)
    }

    @ReactMethod
    fun clearSnapshots(promise: Promise) {
        try {
            AiWidgetStore.clearSnapshots(context)
            AiWidgetRenderer.refresh(context)
            promise.resolve(true)
        } catch (e: RuntimeException) {
            promise.reject("AI_WIDGET_CLEAR_FAILED", e)
        }
    }
}
