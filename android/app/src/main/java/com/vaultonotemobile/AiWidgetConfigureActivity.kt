package com.vaultonotemobile

import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Bundle
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import org.json.JSONObject

/**
 * Opens when a Vaulto widget is added from the launcher's list, and on
 * "reconfigure" (touch and hold → settings, Android 12+): pick which widget
 * built in Vaulto it shows, each previewed natively in this widget's size, or
 * create a new one in the app. Several placed widgets can show different
 * widgets, or the same one in different sizes.
 */
class AiWidgetConfigureActivity : Activity() {

    private var appWidgetId = AppWidgetManager.INVALID_APPWIDGET_ID

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        appWidgetId = intent?.extras?.getInt(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
            ?: AppWidgetManager.INVALID_APPWIDGET_ID
        if (appWidgetId == AppWidgetManager.INVALID_APPWIDGET_ID) {
            finish()
            return
        }
        val bound = AiWidgetStore.boundSchema(this, appWidgetId)
        // Placed from the app's "Add to home screen" (some launchers still open this screen): already chosen.
        if (bound == null) {
            AiWidgetStore.takePendingPin(this)?.let {
                AiWidgetStore.bind(this, appWidgetId, it)
                done()
                return
            }
        }
        // Backing out of a new widget removes it; a widget being reconfigured keeps what it showed.
        setResult(if (bound != null) RESULT_OK else RESULT_CANCELED, resultIntent())
        setContentView(buildContent(bound))
        // The app theme's status bar is white: here it follows the screen, dark at night.
        window.statusBarColor = screenColor
        window.navigationBarColor = screenColor
        @Suppress("DEPRECATION")
        window.decorView.systemUiVisibility = if (night) 0 else
            View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR or (if (android.os.Build.VERSION.SDK_INT >= 26) View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR else 0)
    }

    private fun resultIntent() = Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId)

    private fun done() {
        AppWidgetManager.getInstance(this).updateAppWidget(appWidgetId, AiWidgetRenderer.render(this, appWidgetId))
        setResult(RESULT_OK, resultIntent())
        finish()
    }

    private fun dp(value: Int): Int = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value.toFloat(), resources.displayMetrics).toInt()

    private val night get() = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
    private val textColor get() = if (night) Color.parseColor("#ECEEF1") else Color.parseColor("#1A1A1A")
    private val secondaryColor get() = if (night) Color.parseColor("#9AA3AD") else Color.parseColor("#66707A")
    private val screenColor get() = if (night) Color.parseColor("#101214") else Color.parseColor("#F4F5F7")
    private val accentColor get() = if (night) Color.parseColor("#6EA4FF") else Color.parseColor("#0066FF")

    /** The size this widget is drawn in: its real room once placed, else the size picked in the list. */
    private fun size(): String =
        AiWidgetRenderer.measuredSize(this, appWidgetId)
            ?: AiWidgetRenderer.providerSize(this, appWidgetId)
            ?: AiWidgetLayout.MEDIUM

    /** Preview box (dp) of each size class, roughly as on a phone's home screen. */
    private fun frameOf(size: String): Pair<Int, Int> = when (size) {
        AiWidgetLayout.TINY -> Pair(160, 96)
        AiWidgetLayout.SMALL -> Pair(170, 170)
        AiWidgetLayout.TALL -> Pair(170, 340)
        AiWidgetLayout.LARGE -> Pair(320, 320)
        else -> Pair(320, 160)
    }

    private fun text(value: String, sizeSp: Float, color: Int, bold: Boolean = false) = TextView(this).apply {
        text = value
        setTextColor(color)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, sizeSp)
        if (bold) typeface = Typeface.DEFAULT_BOLD
    }

    private fun buildContent(bound: String?): View {
        val size = size()
        val column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(24), dp(20), dp(24))
        }
        column.addView(text(getString(R.string.aiw_config_title), 22f, textColor, bold = true))
        column.addView(text(getString(R.string.aiw_config_hint), 14f, secondaryColor).apply { setPadding(0, dp(6), 0, dp(12)) })

        val widgets = AiWidgetStore.schemaIds(this).mapNotNull { id ->
            val payload = AiWidgetStore.payload(this, id) ?: return@mapNotNull null
            val schema = payload.optJSONObject("schema") ?: return@mapNotNull null
            Triple(id, schema, payload.optLong("updatedAt", 0L))
        }.sortedByDescending { it.third }

        // "Create a new one" first: with many widgets it was below all of them.
        column.addView(Button(this).apply {
            text = getString(R.string.aiw_config_create)
            isAllCaps = false
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
            minHeight = dp(48)
            // The brand blue in both themes: white on the night accent read below 3:1.
            background = GradientDrawable().apply { cornerRadius = dp(24).toFloat(); setColor(Color.parseColor("#0066FF")) }
            setOnClickListener { createNew() }
        }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(12) })

        if (widgets.isEmpty()) {
            column.addView(text(getString(R.string.aiw_config_empty), 15f, textColor).apply { setPadding(0, dp(8), 0, dp(16)) })
        }
        widgets.forEach { (id, schema, _) -> column.addView(option(id, schema, size, id == bound)) }

        return ScrollView(this).apply {
            setBackgroundColor(screenColor)
            fitsSystemWindows = true
            addView(column)
        }
    }

    /** One saved widget: its title, "shown now", and the widget itself drawn as on the home screen. */
    private fun option(schemaId: String, schema: JSONObject, size: String, current: Boolean): View {
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(12), dp(12), dp(12), dp(12))
            background = GradientDrawable().apply {
                cornerRadius = dp(16).toFloat()
                setColor(if (night) Color.parseColor("#1B1E22") else Color.WHITE)
                if (current) setStroke(dp(2), accentColor)
            }
            isClickable = true
            isFocusable = true
            setOnClickListener { choose(schemaId) }
            contentDescription = AiWidgetLayout.displayName(schema)
        }
        val title = AiWidgetLayout.displayName(schema).ifEmpty { getString(R.string.aiw_untitled) }
        card.addView(text(title, 16f, textColor, bold = true))
        if (current) card.addView(text(getString(R.string.aiw_config_current), 13f, accentColor))

        val (w, h) = frameOf(size)
        val maxWidth = resources.displayMetrics.widthPixels - dp(64)
        // As wide as the card (a bit larger than on the home screen at most).
        val scale = minOf(1.25f, maxWidth / dp(w).toFloat())
        val frame = FrameLayout(this)
        val preview = try {
            AiWidgetRenderer.renderFor(this, appWidgetId, schemaId, size)?.apply(this, frame)
        } catch (e: RuntimeException) {
            null
        }
        if (preview != null) {
            frame.addView(preview, FrameLayout.LayoutParams(dp(w), dp(h)))
            // The preview's own buttons must not fire here: a tap anywhere picks the widget.
            frame.addView(View(this).apply {
                isClickable = true
                setOnClickListener { choose(schemaId) }
                importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            }, FrameLayout.LayoutParams(dp(w), dp(h)))
            frame.scaleX = scale
            frame.scaleY = scale
            frame.pivotX = 0f
            frame.pivotY = 0f
            card.addView(frame, LinearLayout.LayoutParams((dp(w) * scale).toInt(), (dp(h) * scale).toInt()).apply {
                topMargin = dp(10)
                gravity = Gravity.CENTER_HORIZONTAL
            })
        }
        return FrameLayout(this).apply {
            setPadding(0, dp(6), 0, dp(6))
            addView(card)
        }
    }

    private fun choose(schemaId: String) {
        AiWidgetStore.bind(this, appWidgetId, schemaId)
        done()
    }

    /** Keeps the placed widget ("tap to choose") and opens the builder, which binds what is created. */
    private fun createNew() {
        setResult(RESULT_OK, resultIntent())
        AppWidgetManager.getInstance(this).updateAppWidget(appWidgetId, AiWidgetRenderer.render(this, appWidgetId))
        val open = Intent(Intent.ACTION_VIEW, Uri.parse("vaultonote://widgets/bind/$appWidgetId")).apply {
            setPackage(packageName)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        }
        try {
            startActivity(open)
        } catch (e: RuntimeException) {
            // No handler: the widget still asks to be set up when tapped.
        }
        finish()
    }
}
