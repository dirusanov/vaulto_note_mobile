package com.vaultonotemobile

import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.Log
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

/**
 * JS side: src/services/transcriptionForeground.ts. start() while a transcription
 * runs, update() with its progress, stop() in its finally. Every call is safe to
 * repeat and never fails the transcription: a refused start resolves false.
 */
class TranscriptionForegroundModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    override fun getName(): String = "TranscriptionForeground"

    private fun serviceIntent() = Intent(reactContext, TranscriptionForegroundService::class.java)

    /** progress: 0-100, or -1 for unknown. */
    @ReactMethod
    fun start(title: String, text: String, progress: Double, promise: Promise) {
        try {
            val intent = serviceIntent()
                .putExtra(TranscriptionForegroundService.EXTRA_TITLE, title)
                .putExtra(TranscriptionForegroundService.EXTRA_TEXT, text)
                .putExtra(TranscriptionForegroundService.EXTRA_PROGRESS, progress.toInt())
            TranscriptionForegroundService.startRequested()
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    reactContext.startForegroundService(intent)
                } else {
                    reactContext.startService(intent)
                }
            } catch (error: Exception) {
                TranscriptionForegroundService.startFailed()
                throw error
            }
            promise.resolve(true)
        } catch (error: Exception) {
            // Android 12+ refuses to start one from the background
            // (ForegroundServiceStartNotAllowedException): go on without it.
            Log.w("TranscriptionFgs", "start refused", error)
            promise.resolve(false)
        }
    }

    /** Replaces the notification's text and progress; no-op once the service is gone. */
    @ReactMethod
    fun update(title: String, text: String, progress: Double, promise: Promise) {
        try {
            if (TranscriptionForegroundService.running) {
                val manager = reactContext.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
                manager.notify(
                    TranscriptionForegroundService.NOTIFICATION_ID,
                    TranscriptionForegroundService.buildNotification(reactContext, title, text, progress.toInt()),
                )
            }
            promise.resolve(true)
        } catch (error: Exception) {
            promise.resolve(false)
        }
    }

    /**
     * Never a plain stopService: a start may still be on its way, and a service
     * stopped before its startForeground crashes the app. The service stops itself then.
     */
    @ReactMethod
    fun stop(promise: Promise) {
        try {
            TranscriptionForegroundService.requestStop(reactContext)
            promise.resolve(true)
        } catch (error: Exception) {
            promise.resolve(false)
        }
    }

    /** A JS reload (or the bridge going away) must not leave the service and its wake lock behind. */
    override fun invalidate() {
        try {
            TranscriptionForegroundService.requestStop(reactContext)
        } catch (_: Exception) {
        }
        super.invalidate()
    }
}
