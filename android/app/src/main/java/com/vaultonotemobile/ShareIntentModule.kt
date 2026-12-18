package com.vaultonotemobile

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Parcelable
import android.provider.OpenableColumns
import android.util.Log
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableArray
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
        "audio/ogg" to "ogg", "audio/opus" to "ogg", "application/ogg" to "ogg", "audio/x-ogg" to "ogg",
        "audio/flac" to "flac", "audio/x-flac" to "flac",
        "audio/webm" to "webm", "audio/aac" to "aac", "audio/amr" to "amr", "audio/3gpp" to "3gp",
    )

    /**
     * Extensions that already name the detected container: no rename needed. Ogg keeps
     * only ".ogg": Telegram voice messages arrive as ".oga" or ".opus", which some speech
     * services do not accept, while ".ogg" works for both Opus and Vorbis.
     */
    private val SAME_CONTAINER = mapOf(
        "m4a" to setOf("mp4", "m4b", "3gp", "mov"),
        "mp3" to setOf("mpga", "mpeg"),
    )

    /** Telegram and file managers share Ogg voice messages as "application/ogg", not "audio/...". */
    internal fun isAudioType(type: String): Boolean {
        val lower = type.lowercase()
        return lower.startsWith("audio/") || lower == "application/ogg"
    }

    /** The extension to save under: the hint, unless the first bytes name another container. */
    internal fun savedExtension(hinted: String, head: ByteArray): String {
        val actual = sniffAudioExtension(head) ?: return hinted
        return if (actual == hinted || hinted in (SAME_CONTAINER[actual] ?: emptySet())) hinted else actual
    }

    /**
     * Shares JS has not taken yet, oldest first. A queue, not one slot: a second
     * share used to replace a first one JS had not taken, whose copy then stayed
     * in cache/shared for good.
     */
    private val pending = ArrayDeque<Map<String, String?>>()
    /** Copies made by this process (also while still being written): never "orphans". */
    private val produced = HashSet<String>()
    @Volatile private var orphansTaken = false
    var reactContext: ReactApplicationContext? = null

    @Synchronized
    private fun enqueue(payload: Map<String, String?>) {
        pending.addLast(payload)
    }

    @Synchronized
    private fun markProduced(file: File) {
        produced.add(file.absolutePath)
    }

    fun capture(context: Context, intent: Intent?) {
        if (intent == null || intent.action != Intent.ACTION_SEND) return
        // Reopened from Recents after the process died: Android replays the
        // original SEND intent, which was already imported.
        if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return
        val type = intent.type ?: return
        // Consume the intent so a rotation or relaunch does not import it twice.
        intent.action = null
        if (isAudioType(type)) {
            @Suppress("DEPRECATION")
            val uri = intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM)
            // Our own "Send audio recording" offers Vaulto in the chooser too: picking
            // it would import the recording again as a new note (and transcribe it
            // again). A file from our own FileProvider is never a new recording.
            if (uri?.authority?.startsWith(context.packageName + ".") == true) return
            // Copying a large file must not block the UI thread (ANR).
            Thread {
                val path = try {
                    copyToCache(context, uri, type)
                } catch (error: ShareReadException) {
                    Log.w("VaultoShare", "Could not read shared audio $uri: ${error.reason}", error.cause)
                    // Tell JS, so the person sees why nothing opened.
                    enqueue(mapOf("kind" to "error", "reason" to error.reason))
                    emit()
                    return@Thread
                }
                enqueue(mapOf("kind" to "audio", "path" to path, "mimeType" to type, "name" to displayName(context, uri)))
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
        enqueue(payload)
        emit()
    }

    @Synchronized
    fun take(): Map<String, String?>? = pending.removeFirstOrNull()

    /**
     * Copies in cache/shared that an earlier process made and JS never took (the
     * app was killed between the copy and the import): handed out once per process.
     * Files this process copied (queued, taken or still being written) are not included.
     */
    @Synchronized
    fun takeOrphans(context: Context): List<Pair<String, Long>> {
        if (orphansTaken) return emptyList()
        orphansTaken = true
        val queued = pending.mapNotNull { it["path"] }.toSet()
        val files = File(context.cacheDir, "shared").listFiles() ?: return emptyList()
        return files
            .filter { it.isFile && it.absolutePath !in produced && "file://${it.absolutePath}" !in queued }
            .map { "file://${it.absolutePath}" to it.lastModified() }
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

    /** Why a shared file could not be imported: "unreadable" or "empty". */
    class ShareReadException(val reason: String, cause: Throwable? = null) : Exception(reason, cause)

    private fun copyToCache(context: Context, uri: Uri?, mimeType: String?): String {
        if (uri == null) throw ShareReadException("unreadable")
        var target: File? = null
        try {
            val dir = File(context.cacheDir, "shared").apply { mkdirs() }
            // The sharing app's file name, then the path, then the declared type. A share
            // without any of them used to be saved as ".m4a" whatever it contained.
            val hinted = extensionOf(displayName(context, uri))
                ?: extensionOf(uri.lastPathSegment)
                ?: MIME_EXTENSIONS[mimeType?.lowercase()]
                ?: "m4a"
            val stamp = System.currentTimeMillis()
            var file = File(dir, "shared_$stamp.$hinted")
            target = file
            markProduced(file)
            val copied = context.contentResolver.openInputStream(uri)?.use { input ->
                file.outputStream().use { output -> input.copyTo(output) }
            } ?: throw ShareReadException("unreadable")
            if (copied <= 0L) throw ShareReadException("empty")
            val head = ByteArray(16)
            val read = file.inputStream().use { it.read(head) }
            val actual = savedExtension(hinted, if (read > 0) head.copyOf(read) else ByteArray(0))
            if (actual != hinted) {
                val renamed = File(dir, "shared_$stamp.$actual")
                markProduced(renamed)
                if (file.renameTo(renamed)) file = renamed
            }
            return "file://${file.absolutePath}"
        } catch (error: ShareReadException) {
            target?.delete()
            throw error
        } catch (error: Exception) {
            // SecurityException (no permission on the URI), FileNotFoundException, I/O errors.
            target?.delete()
            throw ShareReadException("unreadable", error)
        }
    }
}

/**
 * The deep link (`vaultonote://…`) that created MainActivity, handed to JS once.
 *
 * `Linking.getInitialURL()` is only read when the JS app starts, and `onNewIntent`
 * only fires when the running activity is reused. A launcher shortcut starts the
 * app with FLAG_ACTIVITY_CLEAR_TASK (Android adds it to every manifest shortcut),
 * so while the app is in the background the activity is destroyed and created
 * again in the same process: neither path saw that link and the list opened
 * instead of the shortcut's screen. Every new React root takes the link from
 * here, so a cold start, a recreated activity and a theme remount (nothing to
 * take) each act on it at most once.
 */
object LaunchLinkStore {
    @Volatile private var pending: String? = null

    /** Called before the React root of a new MainActivity starts. */
    @Synchronized
    fun capture(intent: Intent?) {
        pending = null
        if (intent == null || intent.action != Intent.ACTION_VIEW) return
        // Reopened from Recents after the process died: Android replays the
        // link that was already followed.
        if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return
        pending = intent.dataString
    }

    @Synchronized
    fun take(): String? {
        val value = pending
        pending = null
        return value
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

    /** Shared copies an earlier run left behind (once per process): [{ path, modifiedMs }]. */
    @ReactMethod
    fun takeOrphanedShares(promise: Promise) {
        try {
            val list: WritableArray = Arguments.createArray()
            for ((path, modified) in ShareIntentStore.takeOrphans(reactContext)) {
                val item = Arguments.createMap()
                item.putString("path", path)
                item.putDouble("modifiedMs", modified.toDouble())
                list.pushMap(item)
            }
            promise.resolve(list)
        } catch (error: Exception) {
            promise.reject("share_orphans", error)
        }
    }

    /** The deep link that created the current activity (once), or null. */
    @ReactMethod
    fun takeLaunchUrl(promise: Promise) {
        promise.resolve(LaunchLinkStore.take())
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
