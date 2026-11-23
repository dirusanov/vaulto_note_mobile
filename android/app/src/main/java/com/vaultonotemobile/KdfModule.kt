package com.vaultonotemobile

import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.util.concurrent.Executors

/**
 * Native PBKDF2 for unlocking end-to-end encryption: 150 000 iterations take
 * well under a second here, against tens of seconds in JS on Hermes (no JIT).
 * Runs off the JS and UI threads. The JS side falls back to its own
 * implementation if this module is missing or fails.
 */
class KdfModule(reactContext: ReactApplicationContext) : ReactContextBaseJavaModule(reactContext) {
    private val executor = Executors.newSingleThreadExecutor()

    override fun getName(): String = "VaultoKdf"

    @ReactMethod
    fun pbkdf2Sha256(passwordHex: String, saltHex: String, iterations: Double, dkLen: Double, promise: Promise) {
        executor.execute {
            try {
                val key = Pbkdf2Sha256.derive(
                    Pbkdf2Sha256.fromHex(passwordHex),
                    Pbkdf2Sha256.fromHex(saltHex),
                    iterations.toInt(),
                    dkLen.toInt(),
                )
                promise.resolve(Pbkdf2Sha256.toHex(key))
            } catch (error: Exception) {
                promise.reject("KDF_FAILED", error)
            }
        }
    }
}
