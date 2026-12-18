package com.vaultonotemobile

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Parcelable
import android.provider.OpenableColumns
import android.util.Log
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableMap
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.io.File

/**
 * Content shared to Vaulto from another app ("Share -> Vaulto"). Text arrives in
 * the intent; audio arrives as a content:// URI that only this process may read
 * for a short time, so it is copied into the app cache right away.
 */
object ShareIntentStore {
    private val MIME_EXTENSIONS = mapOf(
        "audio/wav" to "wav", "audio/x-wav" to "wav", "audio/wave" to "wav", "audio/vnd.wave" to "wav",
        "audio/mpeg" to "mp3", "audio/mp3" to "mp3",
        "audio/mp4" to "m4a", "audio/m4a" to "m4a", "audio/x-m4a" to "m4a",
        "audio/ogg" to "ogg", "audio/opus" to "ogg",
        "audio/flac" to "flac", "audio/x-flac" to "flac",
        "audio/webm" to "webm", "audio/aac" to "aac", "audio/amr" to "amr", "audio/3gpp" to "3gp",
    )

    /** Extensions that already name the detected container: no rename needed. */
    private val SAME_CONTAINER = mapOf(
        "m4a" to setOf("mp4", "m4b", "3gp", "mov"),
        "mp3" to setOf("mpga", "mpeg"),
        "ogg" to setOf("oga", "opus"),
    )

    @Volatile private var pending: Map<String, String?>? = null
    var reactContext: ReactApplicationContext? = null

    fun capture(context: Context, intent: Intent?) {
        if (intent == null || intent.action != Intent.ACTION_SEND) return
        // Reopened from Recents after the process died: Android replays the
        // original SEND intent, which was already imported.
        if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return
        val type = intent.type ?: return
        // Consume the intent so a rotation or relaunch does not import it twice.
        intent.action = null
        if (type.startsWith("audio/")) {
            @Suppress("DEPRECATION")
            val uri = intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM)
            // Our own "Send audio recording" offers Vaulto in the chooser too: picking
            // it would import the recording again as a new note (and transcribe it
            // again). A file from our own FileProvider is never a new recording.
            if (uri?.authority?.startsWith(context.packageName + ".") == true) return
            // Copying a large file must not block the UI thread (ANR).
            Thread {
                val path = copyToCache(context, uri, type) ?: return@Thread
                pending = mapOf("kind" to "audio", "path" to path, "mimeType" to type, "name" to displayName(context, uri))
                emit()
            }.start()
            return
        }
        val payload: Map<String, String?>? = when {
            type.startsWith("text/") -> {
                val text = intent.getStringExtra(Intent.EXTRA_TEXT)
                if (text.isNullOrBlank()) null else mapOf(
                    "kind" to "text",
                    "text" to text,
                    "subject" to intent.getStringExtra(Intent.EXTRA_SUBJECT),
                )
            }
            else -> null
        }
        if (payload == null) return
        pending = payload
        emit()
    }

    @Synchronized
    fun take(): Map<String, String?>? {
        val value = pending
        pending = null
        return value
    }

    private fun emit() {
        val ctx = reactContext ?: return
        if (!ctx.hasActiveReactInstance()) return
        ctx.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
            .emit("VaultoShareReceived", null)
    }

    private fun displayName(context: Context, uri: Uri?): String? {
        if (uri == null) return null
        return try {
            context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
                if (cursor.moveToFirst()) cursor.getString(0) else null
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun extensionOf(name: String?): String? =
        name?.substringAfterLast('.', "")?.lowercase()?.takeIf { it.length in 1..5 && it.all(Char::isLetterOrDigit) }

    /**
     * The container a file really is, from its first bytes. Cloud speech services pick the
     * decoder from the extension and refuse a WAV or MP3 that is called ".m4a".
     */
    internal fun sniffAudioExtension(head: ByteArray): String? {
        fun starts(offset: Int, vararg bytes: Int): Boolean =
            head.size >= offset + bytes.size && bytes.indices.all { (head[offset + it].toInt() and 0xFF) == bytes[it] }
        return when {
            starts(0, 0x52, 0x49, 0x46, 0x46) && starts(8, 0x57, 0x41, 0x56, 0x45) -> "wav" // RIFF....WAVE
            starts(4, 0x66, 0x74, 0x79, 0x70) -> "m4a" // ....ftyp
            starts(0, 0x4F, 0x67, 0x67, 0x53) -> "ogg" // OggS
            starts(0, 0x66, 0x4C, 0x61, 0x43) -> "flac" // fLaC
            starts(0, 0x1A, 0x45, 0xDF, 0xA3) -> "webm"
            starts(0, 0x49, 0x44, 0x33) -> "mp3" // ID3
            // An MPEG audio frame; ADTS AAC has the same sync with layer bits 00 and is left alone.
            head.size >= 2 && (head[0].toInt() and 0xFF) == 0xFF &&
                (head[1].toInt() and 0xE0) == 0xE0 && (head[1].toInt() and 0x06) != 0 -> "mp3"
            else -> null
        }
    }

    private fun copyToCache(context: Context, uri: Uri?, mimeType: String?): String? {
        if (uri == null) return null
        return try {
            val dir = File(context.cacheDir, "shared").apply { mkdirs() }
            // The sharing app's file name, then the path, then the declared type. A share
            // without any of them used to be saved as ".m4a" whatever it contained.
            val hinted = extensionOf(displayName(context, uri))
                ?: extensionOf(uri.lastPathSegment)
                ?: MIME_EXTENSIONS[mimeType?.lowercase()]
                ?: "m4a"
            val stamp = System.currentTimeMillis()
            var target = File(dir, "shared_$stamp.$hinted")
            context.contentResolver.openInputStream(uri)?.use { input ->
                target.outputStream().use { output -> input.copyTo(output) }
            } ?: return null
            val head = ByteArray(16)
            val read = target.inputStream().use { it.read(head) }
            val actual = sniffAudioExtension(if (read > 0) head.copyOf(read) else ByteArray(0))
            if (actual != null && actual != hinted && hinted !in (SAME_CONTAINER[actual] ?: emptySet())) {
                val renamed = File(dir, "shared_$stamp.$actual")
                if (target.renameTo(renamed)) target = renamed
            }
            "file://${target.absolutePath}"
        } catch (error: Exception) {
            Log.w("VaultoShare", "Could not read shared audio $uri", error)
            null
        }
    }
}

class ShareIntentModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    init {
        ShareIntentStore.reactContext = reactContext
    }

    override fun getName(): String = "VaultoShareIntent"

    /** Returns the content shared most recently (once), or null. */
    @ReactMethod
    fun takePendingShare(promise: Promise) {
        val payload = ShareIntentStore.take()
        if (payload == null) {
            promise.resolve(null)
            return
        }
        val map: WritableMap = Arguments.createMap()
        payload.forEach { (key, value) -> if (value != null) map.putString(key, value) else map.putNull(key) }
        promise.resolve(map)
    }

    /**
     * "Send text…": the system chooser for text/plain, like react-native's Share.share,
     * but without Vaulto itself. Vaulto accepts shared text, so the chooser offered it
     * and picking it saved the note's text again as a new note. Unlike a shared file,
     * shared text carries nothing that says it came from us, so it is kept out of the
     * list rather than recognised on arrival. Resolves once the chooser is open.
     */
    @ReactMethod
    fun shareText(text: String, subject: String?, dialogTitle: String?, promise: Promise) {
        try {
            val send = Intent(Intent.ACTION_SEND).apply {
                setTypeAndNormalize("text/plain")
                putExtra(Intent.EXTRA_TEXT, text)
                if (!subject.isNullOrEmpty()) putExtra(Intent.EXTRA_SUBJECT, subject)
            }
            val chooser = Intent.createChooser(send, dialogTitle)
            val own = ownTargets(send)
            if (own.isNotEmpty()) chooser.putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS, own)
            val activity = reactContext.currentActivity
            if (activity != null) {
                activity.startActivity(chooser)
            } else {
                reactContext.startActivity(chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            }
            promise.resolve(null)
        } catch (error: Exception) {
            promise.reject("E_SHARE_TEXT", "Failed to open share dialog", error)
        }
    }

    /** This app's own activities that would accept [intent]. */
    private fun ownTargets(intent: Intent): Array<Parcelable> = try {
        reactContext.packageManager.queryIntentActivities(intent, 0)
            .map { it.activityInfo }
            .filter { it.packageName == reactContext.packageName }
            .map { ComponentName(it.packageName, it.name) as Parcelable }
            .toTypedArray()
    } catch (_: Exception) {
        emptyArray()
    }

    // Required by NativeEventEmitter on the JS side.
    @ReactMethod
    fun addListener(eventName: String) = Unit

    @ReactMethod
    fun removeListeners(count: Int) = Unit
}
