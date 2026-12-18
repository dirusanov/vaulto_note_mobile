package com.vaultonotemobile

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.util.Log
import java.util.concurrent.atomic.AtomicInteger

/**
 * Keeps the process alive while a recording is turned into text on the phone
 * (Whisper on the CPU: minutes for a long recording) or a long recording is
 * uploaded for transcription. Without it a backgrounded app is the first thing
 * the system kills or freezes, and the whole transcription is lost.
 *
 * Type dataSync ("local file processing"); Android 15 caps it at 6 h a day,
 * after which [onTimeout] stops it and the work simply goes on unprotected.
 * Started and stopped from JS through [TranscriptionForegroundModule]; never
 * restarted by the system (START_NOT_STICKY): after a kill there is no job left.
 */
class TranscriptionForegroundService : Service() {
    private var wakeLock: PowerManager.WakeLock? = null
    private var lastStartId = 0

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        lastStartId = startId
        // Every start came through startForegroundService (Android 8+): startForeground
        // must be called now, whatever happens next. A service stopped without it
        // crashes the whole app ("did not then call startForeground()").
        val foreground = enterForeground(intent)
        if (foreground) {
            running = true
            acquireWakeLock()
        }
        val pending = pendingStarts.updateAndGet { (it - 1).coerceAtLeast(0) }
        // JS said stop before this start got here (a short job that ended at once),
        // or the start was not allowed (the daily dataSync time is used up: the
        // transcription still runs, only without the protection). A newer start
        // still on its way keeps the service: stopSelf(startId) ignores older ids.
        if (!foreground || (stopRequested && pending == 0)) stopSelf(startId)
        return START_NOT_STICKY
    }

    /** startForeground with the full notification, then with a bare one; false if neither was allowed. */
    private fun enterForeground(intent: Intent?): Boolean {
        val attempts = listOf<() -> Notification>(
            {
                buildNotification(
                    this,
                    intent?.getStringExtra(EXTRA_TITLE),
                    intent?.getStringExtra(EXTRA_TEXT),
                    intent?.getIntExtra(EXTRA_PROGRESS, -1) ?: -1,
                )
            },
            { buildNotification(this, null, null, -1) },
        )
        for (build in attempts) {
            try {
                ensureChannel(this)
                val notification = build()
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
                } else {
                    startForeground(NOTIFICATION_ID, notification)
                }
                return true
            } catch (error: Exception) {
                Log.w(TAG, "Could not start the transcription foreground service", error)
            }
        }
        return false
    }

    /** Android 15+: the daily dataSync budget ran out. Must stop within seconds. */
    override fun onTimeout(startId: Int, fgsType: Int) {
        Log.w(TAG, "Transcription foreground service timed out")
        stopSelf(lastStartId)
    }

    override fun onDestroy() {
        running = false
        releaseWakeLock()
        stopForeground(STOP_FOREGROUND_REMOVE)
        super.onDestroy()
    }

    private fun acquireWakeLock() {
        if (wakeLock?.isHeld == true) return
        val power = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
        wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "VaultoNote:transcription").apply {
            setReferenceCounted(false)
            // A safety net if JS never says stop (the service itself dies with the process).
            acquire(WAKE_LOCK_MAX_MS)
        }
    }

    private fun releaseWakeLock() {
        try {
            wakeLock?.takeIf { it.isHeld }?.release()
        } catch (_: Exception) {
        }
        wakeLock = null
    }

    companion object {
        private const val TAG = "TranscriptionFgs"
        private const val CHANNEL_ID = "vaulto_transcription"
        const val NOTIFICATION_ID = 2002
        const val EXTRA_TITLE = "title"
        const val EXTRA_TEXT = "text"
        const val EXTRA_PROGRESS = "progress"
        private const val WAKE_LOCK_MAX_MS = 3L * 60 * 60 * 1000

        @Volatile
        var running = false
            private set

        /**
         * startForegroundService calls whose onStartCommand has not run yet. While
         * one is on its way the service must not be stopped from outside: it would
         * die before calling startForeground, and Android crashes the app for that.
         */
        private val pendingStarts = AtomicInteger(0)

        /** JS released the service; the next onStartCommand stops it right after startForeground. */
        @Volatile
        private var stopRequested = false

        /** Before startForegroundService; undo with [startFailed] if that throws. */
        fun startRequested() {
            stopRequested = false
            pendingStarts.incrementAndGet()
        }

        /** startForegroundService threw (refused from the background): no onStartCommand will come. */
        fun startFailed() {
            pendingStarts.updateAndGet { (it - 1).coerceAtLeast(0) }
        }

        /**
         * Stops the service now if that is safe, otherwise leaves it to the
         * pending onStartCommand (startForeground first, then stopSelf).
         */
        fun requestStop(context: Context) {
            stopRequested = true
            if (pendingStarts.get() == 0) {
                context.stopService(Intent(context, TranscriptionForegroundService::class.java))
            }
        }

        private fun ensureChannel(context: Context) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
            val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            // Re-registering only renames the channel (after a language change); the user's settings stay.
            val channel = NotificationChannel(
                CHANNEL_ID,
                context.getString(R.string.transcription_notification_channel),
                NotificationManager.IMPORTANCE_LOW,
            ).apply {
                setShowBadge(false)
                enableVibration(false)
                enableLights(false)
                setSound(null, null)
            }
            manager.createNotificationChannel(channel)
        }

        /** progress: 0-100, or -1 for "working, amount unknown". */
        fun buildNotification(context: Context, title: String?, text: String?, progress: Int): Notification {
            val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Notification.Builder(context, CHANNEL_ID)
            } else {
                @Suppress("DEPRECATION")
                Notification.Builder(context).setPriority(Notification.PRIORITY_LOW)
            }
            val contentIntent = context.packageManager.getLaunchIntentForPackage(context.packageName)?.let {
                PendingIntent.getActivity(
                    context,
                    NOTIFICATION_ID,
                    it,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
                )
            }
            builder
                .setContentTitle(title?.takeIf { it.isNotBlank() } ?: context.getString(R.string.transcription_notification_title))
                .setSmallIcon(R.drawable.ic_notification_transcribe)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setShowWhen(false)
                .setCategory(Notification.CATEGORY_PROGRESS)
                .setContentIntent(contentIntent)
                // The note's words are never shown, but keep it off the lock screen like the recording one.
                .setVisibility(Notification.VISIBILITY_SECRET)
                .setProgress(100, progress.coerceIn(0, 100), progress < 0)
            if (!text.isNullOrBlank()) builder.setContentText(text)
            // Default behaviour on Android 12+: the notification appears only after ~10 s,
            // so a short recording never flashes one.
            return builder.build()
        }
    }
}
