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

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        ensureChannel(this)
        val notification = buildNotification(
            this,
            intent?.getStringExtra(EXTRA_TITLE),
            intent?.getStringExtra(EXTRA_TEXT),
            intent?.getIntExtra(EXTRA_PROGRESS, -1) ?: -1,
        )
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
            running = true
            acquireWakeLock()
        } catch (error: Exception) {
            // Not allowed now (e.g. the daily dataSync time is used up): the
            // transcription still runs, only without the protection.
            Log.w(TAG, "Could not start the transcription foreground service", error)
            stopSelf()
        }
        return START_NOT_STICKY
    }

    /** Android 15+: the daily dataSync budget ran out. Must stop within seconds. */
    override fun onTimeout(startId: Int, fgsType: Int) {
        Log.w(TAG, "Transcription foreground service timed out")
        stopSelf()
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
                .setSmallIcon(R.drawable.ic_tile_mic)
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
