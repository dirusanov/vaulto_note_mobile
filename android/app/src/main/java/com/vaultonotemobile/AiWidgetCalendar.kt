package com.vaultonotemobile

import android.Manifest
import android.app.AlarmManager
import android.app.PendingIntent
import android.content.ContentUris
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.CalendarContract
import java.util.Calendar
import java.util.TimeZone

/**
 * Events of the phone's calendar for widgets, read here on the phone with
 * CalendarContract (nothing goes to a server), so "next meeting" and the day's
 * plan stay current without opening the app. Needs READ_CALENDAR, which the
 * app asks for only when someone saves a widget that shows the calendar.
 */
object AiWidgetCalendar {
    const val ACTION_REFRESH = "com.vaultonotemobile.AI_WIDGET_REFRESH"
    private const val MINUTE = 60_000L
    private const val DAY = 86_400_000L

    data class Event(val id: Long, val title: String, val begin: Long, val end: Long, val allDay: Boolean)

    fun allowed(context: Context): Boolean =
        context.checkSelfPermission(Manifest.permission.READ_CALENDAR) == PackageManager.PERMISSION_GRANTED

    fun startOfDay(at: Long): Long = Calendar.getInstance().apply {
        timeInMillis = at
        set(Calendar.HOUR_OF_DAY, 0); set(Calendar.MINUTE, 0); set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0)
    }.timeInMillis

    /** All-day events are stored at UTC midnight: the same calendar date at local midnight. */
    private fun localFromUtcDate(utc: Long): Long {
        val u = Calendar.getInstance(TimeZone.getTimeZone("UTC")).apply { timeInMillis = utc }
        return Calendar.getInstance().apply {
            clear()
            set(u.get(Calendar.YEAR), u.get(Calendar.MONTH), u.get(Calendar.DAY_OF_MONTH))
        }.timeInMillis
    }

    /** Events overlapping [from, to) that have not ended by `now`, by start; null without permission. */
    fun events(context: Context, from: Long, to: Long, now: Long, limit: Int): List<Event>? {
        if (!allowed(context)) return null
        val uri = CalendarContract.Instances.CONTENT_URI.buildUpon().also {
            // A day on each side: all-day events are in UTC.
            ContentUris.appendId(it, from - DAY)
            ContentUris.appendId(it, to + DAY)
        }.build()
        val projection = arrayOf(
            CalendarContract.Instances.EVENT_ID,
            CalendarContract.Instances.TITLE,
            CalendarContract.Instances.BEGIN,
            CalendarContract.Instances.END,
            CalendarContract.Instances.ALL_DAY,
            CalendarContract.Instances.SELF_ATTENDEE_STATUS,
        )
        val selection = "${CalendarContract.Instances.VISIBLE} = 1 AND " +
            "(${CalendarContract.Instances.STATUS} IS NULL OR ${CalendarContract.Instances.STATUS} != ${CalendarContract.Events.STATUS_CANCELED})"
        val result = mutableListOf<Event>()
        try {
            context.contentResolver.query(uri, projection, selection, null, "${CalendarContract.Instances.BEGIN} ASC")?.use { c ->
                while (c.moveToNext()) {
                    if (c.getInt(5) == CalendarContract.Attendees.ATTENDEE_STATUS_DECLINED) continue
                    val allDay = c.getInt(4) != 0
                    val begin = if (allDay) localFromUtcDate(c.getLong(2)) else c.getLong(2)
                    val end = if (allDay) localFromUtcDate(c.getLong(3)) else c.getLong(3)
                    if (end <= now || end <= from || begin >= to) continue
                    result.add(Event(c.getLong(0), c.getString(1)?.trim().orEmpty(), begin, maxOf(end, begin), allDay))
                }
            }
        } catch (e: RuntimeException) {
            return emptyList()
        }
        return result.sortedWith(compareBy<Event> { it.allDay && it.begin < now }.thenBy { it.begin }).take(limit)
    }

    fun openEvent(context: Context, event: Event): PendingIntent =
        AiWidgetRenderer.openLink(context, ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, event.id).toString())

    /**
     * Redraw again when "in 25 min" turns stale or a meeting starts or ends:
     * every 5 minutes in the hour before an event, otherwise every 15. An
     * inexact alarm (no exact-alarm permission); the earliest wins.
     */
    fun scheduleRefresh(context: Context, now: Long, events: List<Event>) {
        val next = events.filter { !it.allDay }.flatMap { listOf(it.begin, it.end) }.filter { it > now }.minOrNull()
        var at = now + 15 * MINUTE
        if (next != null) at = minOf(at, if (next - now <= 60 * MINUTE) minOf(next, now + 5 * MINUTE) else at)
        val prefs = context.getSharedPreferences("vaulto_ai_widgets", Context.MODE_PRIVATE)
        val scheduled = prefs.getLong("calendar_alarm_at", 0L)
        if (scheduled in (now + 1)..at) return
        val intent = Intent(context, AiWidgetActionReceiver::class.java).apply {
            action = ACTION_REFRESH
            data = Uri.parse("vaultowidget://refresh")
        }
        val pending = PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        try {
            (context.getSystemService(Context.ALARM_SERVICE) as AlarmManager).set(AlarmManager.RTC, at, pending)
            prefs.edit().putLong("calendar_alarm_at", at).apply()
        } catch (e: RuntimeException) {
            // No alarm: the 30-minute widget update still redraws it.
        }
    }
}
