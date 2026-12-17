package com.vaultonotemobile

import android.app.Activity
import android.app.UiModeManager
import android.content.Context
import android.graphics.Color
import android.os.Build
import android.util.Log
import androidx.appcompat.app.AppCompatDelegate
import androidx.core.view.WindowCompat
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.UiThreadUtil

/**
 * The theme chosen in Settings (System / Light / Dark), kept where native code
 * can read it before the first frame. JS stores the choice in AsyncStorage,
 * which is only readable once React Native is up - too late for the splash
 * screen and window background, which then followed the system theme and
 * flipped when the app painted its own.
 */
object ThemePreferenceStore {
    private const val PREFS = "vaulto_theme"
    private const val KEY = "preference"

    fun read(context: Context): String =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null) ?: "system"

    private fun appCompatMode(preference: String): Int = when (preference) {
        "dark" -> AppCompatDelegate.MODE_NIGHT_YES
        "light" -> AppCompatDelegate.MODE_NIGHT_NO
        else -> AppCompatDelegate.MODE_NIGHT_FOLLOW_SYSTEM
    }

    /** Called from Application.onCreate, before any activity resolves its theme. */
    fun applyStored(context: Context) {
        AppCompatDelegate.setDefaultNightMode(appCompatMode(read(context)))
    }

    fun save(context: Context, preference: String) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit().putString(KEY, preference).apply()
        // Android 12+ draws the splash screen itself before the app process
        // starts; this per-app night mode is what it uses to pick light or dark.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val mode = when (preference) {
                "dark" -> UiModeManager.MODE_NIGHT_YES
                "light" -> UiModeManager.MODE_NIGHT_NO
                else -> UiModeManager.MODE_NIGHT_AUTO
            }
            context.getSystemService(UiModeManager::class.java)?.setApplicationNightMode(mode)
        }
    }

    fun apply(context: Context, preference: String) {
        save(context, preference)
        // Native UI (dialogs, pickers, window background) follows at once;
        // uiMode is in the activity's configChanges, so nothing is recreated.
        val mode = appCompatMode(preference)
        UiThreadUtil.runOnUiThread {
            if (AppCompatDelegate.getDefaultNightMode() != mode) {
                AppCompatDelegate.setDefaultNightMode(mode)
            }
        }
    }
}

/**
 * React Native sets the navigation bar's light or dark look once, when the
 * activity is created (WindowUtil.enableEdgeToEdge). uiMode is in the
 * activity's configChanges, so a theme switch does not recreate it, and the bar
 * kept the old look until the next cold start: white under the dark theme,
 * dark under the light one. JS reports the resolved scheme on every change and
 * this mirrors enableEdgeToEdge for it.
 */
object NavigationBarAppearance {
    fun apply(activity: Activity, isDark: Boolean) {
        val window = activity.window ?: return
        val controller = WindowCompat.getInsetsController(window, window.decorView)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            // Not gated on isNavigationBarContrastEnforced: with a transparent
            // bar the light flag also picks the scrim the system draws.
            controller.isAppearanceLightNavigationBars = !isDark
            Log.i(
                "VaultoTheme",
                "navigation bar dark=$isDark contrast=${window.isNavigationBarContrastEnforced} " +
                    "light=${controller.isAppearanceLightNavigationBars}",
            )
        } else {
            val light = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !isDark
            @Suppress("DEPRECATION")
            window.navigationBarColor = if (light) {
                Color.argb(0xe6, 0xFF, 0xFF, 0xFF)
            } else {
                Color.argb(0x80, 0x1b, 0x1b, 0x1b)
            }
            controller.isAppearanceLightNavigationBars = light
        }
    }
}

class ThemePreferenceModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    override fun getName(): String = "ThemePreference"

    @ReactMethod
    fun setPreference(preference: String) {
        val value = if (preference == "dark" || preference == "light") preference else "system"
        ThemePreferenceStore.apply(reactContext.applicationContext, value)
    }

    /** The scheme the app is drawn in now ("dark" or "light"). */
    @ReactMethod
    fun setNavigationBarScheme(scheme: String) {
        val activity = reactContext.currentActivity
        if (activity == null) {
            Log.w(TAG, "setNavigationBarScheme($scheme): no current activity")
            return
        }
        val isDark = scheme == "dark"
        UiThreadUtil.runOnUiThread {
            NavigationBarAppearance.apply(activity, isDark)
            // The night-mode switch reaches the window after this call (the
            // configuration change is delivered later); apply once more after it.
            activity.window?.decorView?.postDelayed({ NavigationBarAppearance.apply(activity, isDark) }, 400)
        }
    }

    private companion object {
        const val TAG = "VaultoTheme"
    }
}
